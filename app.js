const API_STATE = "/api/state";
const API_RESET = "/api/reset";
const LOCAL_STORAGE_KEY = "monthly-expense-manager";
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const today = new Date();
const currentMonth = today.toISOString().slice(0, 7);

let state = null;
let selectedMonth = currentMonth;
let transactionFilter = "all";
let editingTransactionId = "";
let selectedTransactionIds = new Set();
let transactionRange = { from: "", to: "" };
let transactionSearchQuery = "";
let transactionPage = 1;
let transactionPageSize = 10;
let apiAvailable = true;

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function createDefaultState() {
  return {
    categories: ["Food", "Bills", "Travel", "Shopping", "Health", "Entertainment", "Rent", "Salary", "Other"],
    accounts: [],
    budgets: {},
    bills: [],
    transactions: []
  };
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || "The expense manager server could not complete the request.");
  }
  return payload;
}

async function loadState() {
  const browserBackup = localStorage.getItem(LOCAL_STORAGE_KEY);
  try {
    state = await requestJson(API_STATE);
    apiAvailable = true;
    if (browserBackup && !localStorage.getItem(`${LOCAL_STORAGE_KEY}-migrated`)) {
      state = JSON.parse(browserBackup);
      await saveState();
      localStorage.setItem(`${LOCAL_STORAGE_KEY}-migrated`, "true");
    }
  } catch {
    apiAvailable = false;
    if (browserBackup) {
      try {
        state = JSON.parse(browserBackup);
      } catch {
        state = createDefaultState();
      }
    } else {
      state = createDefaultState();
    }
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  }
}

async function saveState() {
  if (apiAvailable) {
    try {
      state = await requestJson(API_STATE, {
        method: "PUT",
        body: JSON.stringify(state)
      });
      return;
    } catch {
      apiAvailable = false;
    }
  }

  localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
}

function allItems() {
  return state.transactions;
}

function monthItems() {
  return state.transactions.filter((item) => item.date.startsWith(selectedMonth));
}

function filteredTransactions() {
  const search = transactionSearchQuery.trim().toLowerCase();
  return allItems()
    .filter((item) => transactionFilter === "all" || item.type === transactionFilter)
    .filter((item) => (!transactionRange.from || item.date >= transactionRange.from) && (!transactionRange.to || item.date <= transactionRange.to))
    .filter((item) => {
      if (!search) return true;
      return String(item.account || "").toLowerCase().includes(search);
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

function expenseByCategory(category) {
  return monthItems()
    .filter((item) => item.type === "expense" && item.category === category)
    .reduce((sum, item) => sum + Number(item.amount), 0);
}

function formatDate(dateString) {
  return new Date(`${dateString}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function accountLogoFor(accountName) {
  const value = String(accountName || "").trim().toLowerCase();
  if (value === "bank xxx5214") {
    return { src: "assets/Axis_Bank_logo.svg", alt: "Axis Bank" };
  }
  if (value === "pnb xx0894") {
    return { src: "assets/Punjab_National_Bank_new_logo.svg", alt: "Punjab National Bank" };
  }
  return null;
}

function renderAccountDisplay(accountName) {
  const logo = accountLogoFor(accountName);
  const text = escapeHtml(accountName);
  if (!logo) return text;
  return `
    <span class="account-display" aria-label="${text}">
      <img class="account-logo" src="${logo.src}" alt="${logo.alt}" />
      <span class="sr-only">${text}</span>
    </span>
  `;
}

function showStatus(message, type = "ok") {
  const status = $("#serverStatus");
  if (!status) return;
  status.textContent = message;
  status.dataset.type = type;
}

function populateSelects() {
  $("#budgetCategory").innerHTML = state.categories
    .filter((category) => category !== "Salary")
    .map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`)
    .join("");
}

function renderDashboard() {
  const items = monthItems();
  const income = items.filter((item) => item.type === "income").reduce((sum, item) => sum + Number(item.amount), 0);
  const expense = items.filter((item) => item.type === "expense").reduce((sum, item) => sum + Number(item.amount), 0);
  const budgetTotal = Object.values(state.budgets).reduce((sum, value) => sum + Number(value), 0);

  $("#incomeTotal").textContent = currency.format(income);
  $("#expenseTotal").textContent = currency.format(expense);
  $("#balanceTotal").textContent = currency.format(income - expense);
  $("#budgetLeft").textContent = currency.format(budgetTotal - expense);

  const categoryTotals = Object.keys(state.budgets)
    .map((category) => ({ category, amount: expenseByCategory(category) }))
    .filter((item) => item.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  $("#categoryInsight").textContent = categoryTotals[0] ? `${categoryTotals[0].category} leads spending` : "No spending yet";
  drawCategoryChart(categoryTotals);
  renderRecent(items);
  renderBudgetWatch();
  renderUpcomingBills();
}

function drawCategoryChart(data) {
  const canvas = $("#categoryChart");
  const context = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  context.clearRect(0, 0, width, height);
  context.font = "14px system-ui";

  if (!data.length) {
    context.fillStyle = "#69736d";
    context.fillText("Add expenses to see your spending chart.", 24, 42);
    return;
  }

  const colors = ["#23634a", "#0f8272", "#b77619", "#556b8e", "#9c4f6d", "#497a3d", "#b83d36"];
  const total = data.reduce((sum, item) => sum + item.amount, 0);
  let start = -Math.PI / 2;
  data.forEach((item, index) => {
    const slice = (item.amount / total) * Math.PI * 2;
    context.beginPath();
    context.moveTo(130, 130);
    context.arc(130, 130, 92, start, start + slice);
    context.closePath();
    context.fillStyle = colors[index % colors.length];
    context.fill();
    start += slice;
  });

  data.slice(0, 6).forEach((item, index) => {
    const y = 54 + index * 30;
    context.fillStyle = colors[index % colors.length];
    context.fillRect(292, y - 12, 16, 16);
    context.fillStyle = "#202522";
    context.fillText(`${item.category} ${currency.format(item.amount)}`, 318, y);
  });
}

function renderRecent(items) {
  const recent = [...items].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  $("#recentTransactions").innerHTML = recent.length ? recent.map((item) => `
    <div class="list-item">
      <div>
        <div class="item-title">${escapeHtml(item.note || item.category)}</div>
        <div class="item-meta">${formatDate(item.date)} - ${escapeHtml(item.category)} - ${escapeHtml(item.account)}</div>
      </div>
      <strong class="amount ${item.type}">${item.type === "income" ? "+" : "-"}${currency.format(item.amount)}</strong>
    </div>
  `).join("") : `<div class="empty">No transactions yet.</div>`;
}

function renderBudgetWatch() {
  const rows = Object.entries(state.budgets).map(([category, limit]) => {
    const spent = expenseByCategory(category);
    const percent = limit ? Math.min((spent / limit) * 100, 100) : 0;
    const over = spent > limit;
    return `
      <div class="budget-line">
        <div>
          <div class="item-title">${escapeHtml(category)}</div>
          <div class="item-meta">${currency.format(spent)} of ${currency.format(limit)}</div>
          <div class="progress ${over ? "over" : ""}" style="--value:${percent}%"><span></span></div>
        </div>
        <strong class="amount ${over ? "expense" : "income"}">${over ? "Over" : `${Math.round(percent)}%`}</strong>
      </div>
    `;
  });
  $("#budgetWatch").innerHTML = rows.join("");
  $("#budgetRows").innerHTML = rows.join("");
  $("#budgetInsight").textContent = "Live against this month";
}

function renderUpcomingBills() {
  const upcoming = [...state.bills].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const markup = upcoming.map((bill) => `
    <div class="bill-line">
      <div>
        <div class="item-title">${escapeHtml(bill.name)}</div>
        <div class="item-meta">${formatDate(bill.dueDate)} - ${escapeHtml(bill.repeat)}</div>
      </div>
      <strong>${currency.format(bill.amount)}</strong>
    </div>
  `).join("");
  $("#upcomingBills").innerHTML = markup || `<div class="empty">No upcoming bills.</div>`;
  $("#billRows").innerHTML = markup || `<div class="empty">No bills added yet.</div>`;
}

function renderTransactions() {
  const existingIds = new Set(state.transactions.map((item) => item.id));
  selectedTransactionIds = new Set([...selectedTransactionIds].filter((id) => existingIds.has(id)));

  const rows = filteredTransactions();
  const totalRows = rows.length;
  const pageSizeShell = $("#transactionPageSize")?.closest(".page-size-shell");
  if (pageSizeShell) pageSizeShell.hidden = totalRows <= 10;
  if (totalRows <= 10) transactionPageSize = 10;
  const pageSize = transactionPageSize === "all" ? totalRows || 1 : transactionPageSize;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  transactionPage = Math.min(Math.max(1, transactionPage), totalPages);
  const pageStart = transactionPageSize === "all" ? 0 : (transactionPage - 1) * pageSize;
  const pageRows = transactionPageSize === "all" ? rows : rows.slice(pageStart, pageStart + pageSize);

  const categoryOptions = state.categories
    .map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`)
    .join("");
  const accountOptions = state.accounts
    .map((account) => `<option value="${escapeHtml(account.name)}">${escapeHtml(account.name)}</option>`)
    .join("");

  $("#transactionRows").innerHTML = pageRows.length ? pageRows.map((item) => `
    <tr class="${editingTransactionId === item.id ? "editing-row" : ""}">
      <td>
        <input type="checkbox" data-transaction-check="${item.id}" ${selectedTransactionIds.has(item.id) ? "checked" : ""} />
      </td>
      <td>
        ${editingTransactionId === item.id
          ? `<input class="table-input" type="date" data-inline-date="${item.id}" value="${escapeHtml(item.date)}" />`
          : formatDate(item.date)}
      </td>
      <td>
        ${editingTransactionId === item.id
          ? `<input class="table-input" type="text" data-inline-note="${item.id}" value="${escapeHtml(item.note || "")}" placeholder="Note" />
             <div class="inline-meta-row">
               <select class="table-select" data-inline-category="${item.id}">${categoryOptions}</select>
               <select class="table-select" data-inline-type="${item.id}">
                 <option value="expense">Expense</option>
                 <option value="income">Income</option>
               </select>
             </div>`
          : `<strong>${escapeHtml(item.note || item.category)}</strong><br><span class="item-meta">${escapeHtml(item.category)}</span>`}
      </td>
      <td>
        ${editingTransactionId === item.id
          ? `<select class="table-select" data-inline-account="${item.id}">${accountOptions}</select>`
          : renderAccountDisplay(item.account)}
      </td>
      <td>
        ${editingTransactionId === item.id
          ? `<input class="table-input" type="number" min="0.01" step="0.01" data-inline-amount="${item.id}" value="${Number(item.amount)}" />`
          : `<strong class="amount ${item.type}">${item.type === "income" ? "+" : "-"}${currency.format(item.amount)}</strong>`}
      </td>
      <td>
        <div class="row-actions">
          ${editingTransactionId === item.id
            ? `<button class="icon-action" title="Save" data-inline-save="${item.id}">Save</button>
               <button class="icon-action" title="Cancel" data-inline-cancel="${item.id}">Cancel</button>`
            : `<button class="icon-action" title="Edit" data-edit="${item.id}">Edit</button>`}
          <button class="icon-action" title="Delete" data-delete="${item.id}">X</button>
        </div>
      </td>
    </tr>
  `).join("") : `<tr><td colspan="6" class="empty">No transactions match this view.</td></tr>`;

  const visibleIds = pageRows.map((item) => item.id);
  const visibleSelectedCount = visibleIds.filter((id) => selectedTransactionIds.has(id)).length;
  const selectAll = $("#selectAllTransactions");
  if (selectAll) {
    selectAll.checked = visibleIds.length > 0 && visibleSelectedCount === visibleIds.length;
    selectAll.indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < visibleIds.length;
  }

  const selectedCount = selectedTransactionIds.size;
  const bulkDeleteButton = $("#deleteSelectedTransactions");
  if (bulkDeleteButton) {
    bulkDeleteButton.disabled = selectedCount === 0;
    bulkDeleteButton.textContent = `Delete Selected (${selectedCount})`;
  }

  const pageSummary = $("#transactionPageSummary");
  if (pageSummary) {
    const from = totalRows ? pageStart + 1 : 0;
    const to = Math.min(pageStart + pageRows.length, totalRows);
    pageSummary.textContent = `Showing ${from} to ${to} of ${totalRows} transactions`;
  }
  const prevButton = $("#transactionPrevPage");
  const nextButton = $("#transactionNextPage");
  if (prevButton) prevButton.disabled = transactionPage <= 1;
  if (nextButton) nextButton.disabled = transactionPage >= totalPages;

  const pageSizeSelect = $("#transactionPageSize");
  if (pageSizeSelect) pageSizeSelect.value = String(transactionPageSize);

  if (!editingTransactionId) return;
  const editing = state.transactions.find((entry) => entry.id === editingTransactionId);
  if (!editing) {
    editingTransactionId = "";
    return;
  }
  const categoryField = $(`[data-inline-category="${editingTransactionId}"]`);
  const typeField = $(`[data-inline-type="${editingTransactionId}"]`);
  const accountField = $(`[data-inline-account="${editingTransactionId}"]`);
  if (categoryField) categoryField.value = editing.category;
  if (typeField) typeField.value = editing.type;
  if (accountField) accountField.value = editing.account;
}

function renderAccounts() {
  const cards = state.accounts.map((account) => {
    const movement = state.transactions
      .filter((item) => item.account === account.name)
      .reduce((sum, item) => sum + (item.type === "income" ? Number(item.amount) : -Number(item.amount)), 0);
    const balance = Number(account.openingBalance) + movement;
    return `
      <article class="account-card">
        <span class="item-meta">${escapeHtml(account.name)}</span>
        <strong>${currency.format(balance)}</strong>
      </article>
    `;
  });
  $("#accountRows").innerHTML = cards.join("");
}

function renderAll() {
  populateSelects();
  renderDashboard();
  renderTransactions();
  renderAccounts();
}

function setView(view) {
  $$(".view").forEach((section) => section.classList.toggle("active", section.id === view));
  $$(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
  $("#viewTitle").textContent = view[0].toUpperCase() + view.slice(1);
}

function formatMoney(value) {
  return currency.format(Number(value) || 0);
}

function download(filename, text, type = "application/json") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function expenseReportData() {
  const expenses = state.transactions
    .filter((item) => item.type === "expense")
    .sort((a, b) => b.date.localeCompare(a.date));
  const total = expenses.reduce((sum, item) => sum + Number(item.amount), 0);
  const average = expenses.length ? total / expenses.length : 0;
  const categoryTotals = expenses.reduce((map, item) => {
    map.set(item.category, (map.get(item.category) || 0) + Number(item.amount));
    return map;
  }, new Map());
  const monthTotals = expenses.reduce((map, item) => {
    const monthKey = item.date.slice(0, 7);
    map.set(monthKey, (map.get(monthKey) || 0) + Number(item.amount));
    return map;
  }, new Map());
  const topCategory = [...categoryTotals.entries()].sort((a, b) => b[1] - a[1])[0] || null;
  const largestExpense = [...expenses].sort((a, b) => Number(b.amount) - Number(a.amount))[0] || null;

  return {
    expenses,
    total,
    average,
    categoryTotals: [...categoryTotals.entries()].sort((a, b) => b[1] - a[1]),
    monthTotals: [...monthTotals.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    topCategory,
    largestExpense,
    accountCount: new Set(expenses.map((item) => item.account)).size
  };
}

function monthLabel(monthKey) {
  return new Date(`${monthKey}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

function buildExpensePdfHtml() {
  const report = expenseReportData();
  const categoryMax = Math.max(...report.categoryTotals.map(([, amount]) => amount), 1);
  const monthMax = Math.max(...report.monthTotals.map(([, amount]) => amount), 1);
  const now = new Date();
  const generatedAt = now.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short"
  });
  const periodLabel = report.expenses.length
    ? `${formatDate(report.expenses[report.expenses.length - 1].date)} to ${formatDate(report.expenses[0].date)}`
    : "No expense data";
  const rows = report.expenses.map((item) => `
    <tr>
      <td>${escapeHtml(formatDate(item.date))}</td>
      <td>${escapeHtml(item.category)}</td>
      <td>${escapeHtml(item.account)}</td>
      <td>${escapeHtml(item.note || item.category)}</td>
      <td class="amount expense">${formatMoney(item.amount)}</td>
    </tr>
  `).join("");
  const categoryCards = report.categoryTotals.map(([category, amount], index) => {
    const pct = Math.round((amount / (report.total || 1)) * 100);
    return `
      <article class="report-bar">
        <div class="report-bar-head">
          <strong>${index + 1}. ${escapeHtml(category)}</strong>
          <span>${formatMoney(amount)} | ${pct}%</span>
        </div>
        <div class="report-meter"><span style="width:${Math.min((amount / categoryMax) * 100, 100)}%"></span></div>
      </article>
    `;
  }).join("");
  const monthCards = report.monthTotals.map(([monthKey, amount]) => `
    <article class="report-bar">
      <div class="report-bar-head">
        <strong>${escapeHtml(monthLabel(monthKey))}</strong>
        <span>${formatMoney(amount)}</span>
      </div>
      <div class="report-meter"><span class="alt" style="width:${Math.min((amount / monthMax) * 100, 100)}%"></span></div>
    </article>
  `).join("");

  return `<!doctype html>
  <html lang="en">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>Expense Report</title>
      <style>
        :root {
          --ink: #1f2623;
          --muted: #67726c;
          --line: #dfe6df;
          --bg: #f4f7f4;
          --surface: #ffffff;
          --accent: #23634a;
          --accent-2: #0f8272;
          --warn: #b77619;
          --danger: #b83d36;
        }
        * { box-sizing: border-box; }
        html, body { margin: 0; padding: 0; background: var(--bg); color: var(--ink); font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
        body { padding: 28px; }
        a { color: var(--accent); text-decoration: none; }
        .sheet { max-width: 1120px; margin: 0 auto; background: var(--surface); border: 1px solid var(--line); border-radius: 18px; box-shadow: 0 20px 50px rgba(31, 47, 38, 0.08); overflow: hidden; }
        .hero { padding: 28px; background: linear-gradient(135deg, #173127 0%, #214c3d 50%, #0f8272 100%); color: #fff; }
        .hero-top { display: flex; justify-content: space-between; gap: 18px; flex-wrap: wrap; align-items: start; }
        .eyebrow { text-transform: uppercase; letter-spacing: .12em; font-size: 12px; opacity: .8; margin: 0 0 8px; }
        h1 { margin: 0; font-size: 34px; }
        .hero p { margin: 10px 0 0; max-width: 760px; color: rgba(255,255,255,.84); line-height: 1.5; }
        .hero-meta { text-align: right; color: rgba(255,255,255,.84); font-size: 13px; }
        .jump-row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 18px; }
        .jump-row a { display: inline-flex; align-items: center; padding: 8px 12px; border-radius: 999px; background: rgba(255,255,255,.12); color: #fff; font-size: 13px; }
        .content { padding: 24px 28px 32px; }
        .summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 18px; }
        .card { border: 1px solid var(--line); border-radius: 14px; padding: 16px; background: #fff; }
        .card span { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .08em; }
        .card strong { display: block; margin-top: 8px; font-size: 22px; }
        .section { margin-top: 20px; }
        .section-head { display: flex; justify-content: space-between; gap: 16px; align-items: end; margin-bottom: 14px; }
        .section-head p { margin: 0; color: var(--muted); }
        .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
        .stack { display: grid; gap: 10px; }
        .report-bar { border: 1px solid var(--line); border-radius: 12px; padding: 12px; background: #fbfcfb; }
        .report-bar-head { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; margin-bottom: 10px; }
        .report-bar-head span { color: var(--muted); }
        .report-meter { height: 10px; background: #edf1ed; border-radius: 999px; overflow: hidden; }
        .report-meter span { display: block; height: 100%; background: var(--accent); }
        .report-meter span.alt { background: var(--accent-2); }
        table { width: 100%; border-collapse: collapse; }
        th, td { padding: 11px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
        th { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .06em; }
        .amount.expense { color: var(--danger); font-weight: 700; white-space: nowrap; }
        .note { color: var(--muted); }
        .muted { color: var(--muted); }
        .ledger { overflow: hidden; border: 1px solid var(--line); border-radius: 14px; }
        .ledger table tr:hover td { background: #fbfcfb; }
        .foot { margin-top: 16px; color: var(--muted); font-size: 13px; }
        @page { margin: 14mm; }
        @media print {
          body { padding: 0; background: #fff; }
          .sheet { border: 0; border-radius: 0; box-shadow: none; }
          .hero { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          a[href^="#"] { color: inherit; }
        }
        @media (max-width: 900px) {
          .summary, .grid-2 { grid-template-columns: 1fr; }
          .hero-top, .section-head { flex-direction: column; align-items: start; }
          .hero-meta { text-align: left; }
        }
      </style>
    </head>
    <body>
      <article class="sheet">
        <header class="hero">
          <div class="hero-top">
            <div>
              <p class="eyebrow">Expense PDF Export</p>
              <h1>All Expenses</h1>
              <p>This report turns your expense history into a clean, printable snapshot with quick totals, category breakdowns, monthly trend bars, and a detailed ledger.</p>
            </div>
            <div class="hero-meta">
              <div><strong>Generated</strong></div>
              <div>${escapeHtml(generatedAt)}</div>
              <div style="margin-top:10px"><strong>Period</strong></div>
              <div>${escapeHtml(periodLabel)}</div>
            </div>
          </div>
          <nav class="jump-row" aria-label="Report sections">
            <a href="#summary">Summary</a>
            <a href="#categories">Categories</a>
            <a href="#monthly">Monthly trend</a>
            <a href="#ledger">Ledger</a>
          </nav>
        </header>

        <div class="content">
          <section class="summary" id="summary">
            <article class="card"><span>Total spent</span><strong>${formatMoney(report.total)}</strong></article>
            <article class="card"><span>Transactions</span><strong>${report.expenses.length}</strong></article>
            <article class="card"><span>Average expense</span><strong>${formatMoney(report.average)}</strong></article>
            <article class="card"><span>Accounts used</span><strong>${report.accountCount}</strong></article>
          </section>

          <section class="section grid-2">
            <div class="card">
              <div class="section-head">
                <div>
                  <h2 id="categories">Category breakdown</h2>
                  <p>Where the money went, ranked from highest spend to lowest.</p>
                </div>
                <p>${report.topCategory ? `Top category: ${escapeHtml(report.topCategory[0])}` : "No expenses yet"}</p>
              </div>
              <div class="stack">${categoryCards || `<div class="muted">No category data yet.</div>`}</div>
            </div>
            <div class="card">
              <div class="section-head">
                <div>
                  <h2 id="monthly">Monthly trend</h2>
                  <p>A month-by-month view of expense volume.</p>
                </div>
                <p>${report.largestExpense ? `Largest: ${formatMoney(report.largestExpense.amount)}` : "No expense records"}</p>
              </div>
              <div class="stack">${monthCards || `<div class="muted">No monthly trend to show.</div>`}</div>
            </div>
          </section>

          <section class="section ledger" id="ledger">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Category</th>
                  <th>Account</th>
                  <th>Description</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                ${rows || `<tr><td colspan="5" class="muted">No expenses available for export.</td></tr>`}
              </tbody>
            </table>
          </section>

          <div class="foot">
            <strong>Interpretation tip:</strong> Use the category section to spot spending concentration, then scan the ledger for the exact transactions behind it.
          </div>
        </div>
      </article>
    </body>
  </html>`;
}

function exportExpensePdf() {
  const popup = window.open("", "_blank", "noopener,noreferrer,width=1200,height=900");
  if (!popup) {
    showStatus("Allow pop-ups to export the PDF report.", "error");
    return;
  }

  let printed = false;
  const printOnce = () => {
    if (printed) return;
    printed = true;
    popup.focus();
    try {
      popup.print();
    } catch (error) {
      showStatus("The PDF preview could not be opened.", "error");
    }
  };

  popup.onload = () => setTimeout(printOnce, 250);
  popup.document.open();
  popup.document.write(buildExpensePdfHtml());
  popup.document.close();
  setTimeout(printOnce, 1500);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const nextCharacter = text[index + 1];

    if (character === '"' && inQuotes && nextCharacter === '"') {
      field += '"';
      index += 1;
    } else if (character === '"') {
      inQuotes = !inQuotes;
    } else if (character === "," && !inQuotes) {
      row.push(field);
      field = "";
    } else if ((character === "\n" || character === "\r") && !inQuotes) {
      if (character === "\r" && nextCharacter === "\n") index += 1;
      row.push(field);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }

  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function normalizeHeader(value) {
  return value.trim().toLowerCase().replaceAll(" ", "");
}

function firstHeaderIndex(headers, names) {
  for (const name of names) {
    const index = headers.indexOf(name);
    if (index >= 0) return index;
  }
  return -1;
}

function normalizeCsvDate(value) {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const shortDate = trimmed.match(/^(\d{1,2})-(\d{1,2})-(\d{2})$/);
  if (shortDate) {
    const [, day, month, year] = shortDate;
    return `20${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toISOString().slice(0, 10);
}

function parseAmount(value) {
  const cleaned = String(value || "").replaceAll(",", "").trim();
  if (!cleaned || cleaned === "-") return 0;
  const amount = Number(cleaned);
  return Number.isFinite(amount) ? amount : 0;
}

function normalizeText(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function transactionFingerprint(transaction) {
  return [
    String(transaction.date || "").trim(),
    String(transaction.type || "").trim().toLowerCase(),
    Number(transaction.amount || 0).toFixed(2),
    normalizeText(transaction.account),
    normalizeText(transaction.note),
    normalizeText(transaction.category)
  ].join("|");
}

function inferCategory(description, type) {
  const text = description.toLowerCase();
  if (type === "income") return "Other";
  if (text.includes("bescom") || text.includes("airtel") || text.includes("mobile") || text.includes("internet")) return "Bills";
  if (text.includes("zepto") || text.includes("swiggy") || text.includes("zomato") || text.includes("grocery")) return "Food";
  if (text.includes("amazon") || text.includes("flipkart") || text.includes("myntra")) return "Shopping";
  if (text.includes("metro") || text.includes("cab") || text.includes("uber") || text.includes("ola")) return "Travel";
  if (text.includes("hospital") || text.includes("medical") || text.includes("pharmacy")) return "Health";
  return "Other";
}

function accountNameFromFile(fileName = "") {
  const masked = fileName.match(/XX\d+/i);
  const tripleMasked = fileName.match(/XXX\d+/i);
  if (fileName.toLowerCase().includes("pnb")) {
    return masked ? `PNB ${masked[0].toUpperCase()}` : "PNB Bank";
  }
  if (tripleMasked) return `Bank ${tripleMasked[0].toUpperCase()}`;
  if (masked) return `Bank ${masked[0].toUpperCase()}`;
  return "Imported Bank";
}

function findHeaderRow(rows) {
  return rows.findIndex((row) => {
    const headers = row.map(normalizeHeader);
    return headers.includes("date")
      || headers.includes("txndate")
      || headers.includes("trandate")
      || headers.includes("dr")
      || headers.includes("cr")
      || headers.includes("dramount")
      || headers.includes("cramount");
  });
}

function transactionsFromCsv(text, fileName = "") {
  const rows = parseCsv(text);
  const headerIndex = findHeaderRow(rows);
  if (headerIndex < 0 || rows.length <= headerIndex + 1) return [];

  const headers = rows[headerIndex].map(normalizeHeader);
  const column = (name) => headers.indexOf(name);
  const statementType = fileName.toLowerCase().startsWith("acctstatement")
    ? "acctstatement"
    : fileName.toLowerCase().startsWith("pnbone")
      ? "pnbone"
      : "generic";
  const indexes = {
    date: column("date"),
    txnDate: column("txndate"),
    tranDate: column("trandate"),
    valueDate: firstHeaderIndex(headers, ["valuedate", "valuedatedate"]),
    type: column("type"),
    category: column("category"),
    account: column("account"),
    amount: column("amount"),
    debit: column("dramount"),
    credit: column("cramount"),
    debitShort: column("dr"),
    creditShort: column("cr"),
    debitLabel: column("debit"),
    creditLabel: column("credit"),
    description: column("description"),
    particulars: column("particulars"),
    narration: column("narration"),
    note: column("note")
  };
  const bankStatementDateIndex = indexes.txnDate >= 0 ? indexes.txnDate : indexes.tranDate >= 0 ? indexes.tranDate : indexes.date >= 0 ? indexes.date : indexes.valueDate;
  const bankStatementDebitIndex = indexes.debit >= 0 ? indexes.debit : indexes.debitShort >= 0 ? indexes.debitShort : indexes.debitLabel;
  const bankStatementCreditIndex = indexes.credit >= 0 ? indexes.credit : indexes.creditShort >= 0 ? indexes.creditShort : indexes.creditLabel;
  const isBankStatement = bankStatementDateIndex >= 0 && bankStatementDebitIndex >= 0 && bankStatementCreditIndex >= 0;

  if (isBankStatement) {
    const account = accountNameFromFile(fileName);
    const reverseEntrySide = statementType === "acctstatement";
    const descriptionIndex = firstHeaderIndex(headers, [
      statementType === "acctstatement" ? "particulars" : "description",
      "description",
      "particulars",
      "narration",
      "note"
    ]);

    return rows.slice(headerIndex + 1).map((row, rowIndex) => {
      const debit = parseAmount(row[bankStatementDebitIndex]);
      const credit = parseAmount(row[bankStatementCreditIndex]);
      const amount = debit || credit;
      if (!amount) return null;

      const type = reverseEntrySide
        ? (debit ? "income" : "expense")
        : (debit ? "expense" : "income");
      const description = String(row[descriptionIndex] || "").trim();
      const date = normalizeCsvDate(row[bankStatementDateIndex] || "");
      if (!date) {
        throw new Error(`CSV row ${headerIndex + rowIndex + 2} has an invalid transaction date.`);
      }

      return {
        id: crypto.randomUUID(),
        type,
        amount,
        category: inferCategory(description, type),
        account,
        bankType: statementType === "acctstatement" ? "acctstatement" : "pnbone",
        date,
        note: description || "Bank statement import"
      };
    }).filter(Boolean);
  }

  if (indexes.date < 0 || indexes.amount < 0 || indexes.category < 0 || indexes.account < 0) {
    throw new Error("CSV needs date, category, account, and amount columns.");
  }

  return rows.slice(headerIndex + 1).map((row, rowIndex) => {
    const rawAmount = parseAmount(row[indexes.amount]);
    const date = normalizeCsvDate(row[indexes.date] || "");
    const category = String(row[indexes.category] || "").trim();
    const account = String(row[indexes.account] || "").trim();
    const explicitType = String(row[indexes.type] || "").trim().toLowerCase();
    const type = explicitType === "income" || explicitType === "expense"
      ? explicitType
      : rawAmount < 0 ? "expense" : "income";
    const amount = Math.abs(rawAmount);

    if (!date || !category || !account || !Number.isFinite(amount) || amount <= 0) {
      throw new Error(`CSV row ${headerIndex + rowIndex + 2} has missing or invalid transaction data.`);
    }

    return {
      id: crypto.randomUUID(),
      type,
      amount,
      category,
      account,
      bankType: "manual",
      date,
      note: String(row[indexes.note] || "").trim()
    };
  });
}

async function persistAndRender(successMessage) {
  await saveState();
  renderAll();
  showStatus(successMessage);
}

function wireEvents() {
  $$(".nav-item, [data-view-link]").forEach((button) => button.addEventListener("click", () => setView(button.dataset.view || button.dataset.viewLink)));
  $("#activeMonth")?.addEventListener("change", (event) => {
    selectedMonth = String(event.target.value || currentMonth);
    renderDashboard();
  });

  $("#transactionRows").addEventListener("click", async (event) => {
    const editId = event.target.dataset.edit;
    const deleteId = event.target.dataset.delete;
    const inlineSaveId = event.target.dataset.inlineSave;
    const inlineCancelId = event.target.dataset.inlineCancel;
    if (editId) {
      editingTransactionId = editId;
      renderTransactions();
    }
    if (inlineCancelId) {
      editingTransactionId = "";
      renderTransactions();
    }
    if (inlineSaveId) {
      const dateField = $(`[data-inline-date="${inlineSaveId}"]`);
      const noteField = $(`[data-inline-note="${inlineSaveId}"]`);
      const categoryField = $(`[data-inline-category="${inlineSaveId}"]`);
      const typeField = $(`[data-inline-type="${inlineSaveId}"]`);
      const accountField = $(`[data-inline-account="${inlineSaveId}"]`);
      const amountField = $(`[data-inline-amount="${inlineSaveId}"]`);

      const nextAmount = Number(amountField?.value || 0);
      const nextDate = String(dateField?.value || "").trim();
      const nextCategory = String(categoryField?.value || "").trim();
      const nextType = String(typeField?.value || "").trim();
      const nextAccount = String(accountField?.value || "").trim();
      const nextNote = String(noteField?.value || "").trim();

      if (!nextDate || !nextCategory || !nextAccount || !["income", "expense"].includes(nextType) || !Number.isFinite(nextAmount) || nextAmount <= 0) {
        showStatus("Please fill all inline fields with valid values.", "error");
        return;
      }

      state.transactions = state.transactions.map((entry) => (entry.id === inlineSaveId
        ? {
            ...entry,
            date: nextDate,
            note: nextNote,
            category: nextCategory,
            type: nextType,
            account: nextAccount,
            amount: nextAmount
          }
        : entry));
      editingTransactionId = "";
      await persistAndRender("Transaction updated");
    }
    if (deleteId) {
      state.transactions = state.transactions.filter((entry) => entry.id !== deleteId);
      selectedTransactionIds.delete(deleteId);
      if (editingTransactionId === deleteId) editingTransactionId = "";
      await persistAndRender("Deleted from server");
    }
  });

  $("#transactionRows").addEventListener("change", (event) => {
    const checkId = event.target.dataset.transactionCheck;
    if (!checkId) return;
    if (event.target.checked) selectedTransactionIds.add(checkId);
    else selectedTransactionIds.delete(checkId);
    renderTransactions();
  });

  $("#selectAllTransactions").addEventListener("change", (event) => {
    const rows = filteredTransactions();
    const visibleIds = transactionPageSize === "all"
      ? rows.map((item) => item.id)
      : rows.slice((transactionPage - 1) * transactionPageSize, transactionPage * transactionPageSize).map((item) => item.id);
    if (event.target.checked) {
      visibleIds.forEach((id) => selectedTransactionIds.add(id));
    } else {
      visibleIds.forEach((id) => selectedTransactionIds.delete(id));
    }
    renderTransactions();
  });

  $("#deleteSelectedTransactions").addEventListener("click", async () => {
    if (!selectedTransactionIds.size) return;
    state.transactions = state.transactions.filter((entry) => !selectedTransactionIds.has(entry.id));
    selectedTransactionIds = new Set();
    editingTransactionId = "";
    await persistAndRender("Selected transactions deleted");
  });

  $("#applyDateRange").addEventListener("click", () => {
    const from = String($("#rangeFromDate").value || "");
    const to = String($("#rangeToDate").value || "");
    if (from && to && from > to) {
      showStatus("From date should be earlier than or equal to To date.", "error");
      return;
    }
    transactionRange = { from, to };
    transactionPage = 1;
    renderTransactions();
  });

  $("#clearDateRange").addEventListener("click", () => {
    $("#rangeFromDate").value = "";
    $("#rangeToDate").value = "";
    transactionRange = { from: "", to: "" };
    transactionPage = 1;
    renderTransactions();
  });

  $("#transactionSearch").addEventListener("input", (event) => {
    transactionSearchQuery = String(event.target.value || "");
    transactionPage = 1;
    renderTransactions();
  });

  $("#transactionPageSize").addEventListener("change", (event) => {
    const value = String(event.target.value || "10");
    transactionPageSize = value === "all" ? "all" : Number(value);
    transactionPage = 1;
    renderTransactions();
  });
  $$(".segment").forEach((button) => button.addEventListener("click", () => {
    transactionFilter = button.dataset.filter;
    transactionPage = 1;
    $$(".segment").forEach((segment) => segment.classList.toggle("active", segment === button));
    renderTransactions();
  }));

  $("#transactionPrevPage").addEventListener("click", () => {
    transactionPage -= 1;
    renderTransactions();
  });

  $("#transactionNextPage").addEventListener("click", () => {
    transactionPage += 1;
    renderTransactions();
  });

  $("#budgetForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    state.budgets[$("#budgetCategory").value] = Number($("#budgetAmount").value);
    $("#budgetForm").reset();
    await persistAndRender("Budget saved");
  });

  $("#accountForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    state.accounts.push({ id: crypto.randomUUID(), name: $("#accountName").value.trim(), openingBalance: Number($("#accountBalance").value) });
    $("#accountForm").reset();
    await persistAndRender("Account saved");
  });

  $("#billForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    state.bills.push({
      id: crypto.randomUUID(),
      name: $("#billName").value.trim(),
      amount: Number($("#billAmount").value),
      dueDate: $("#billDueDate").value,
      repeat: $("#billRepeat").value,
      paid: false
    });
    $("#billForm").reset();
    await persistAndRender("Bill saved");
  });

  $("#exportJson").addEventListener("click", () => download("expense-manager-backup.json", JSON.stringify(state, null, 2)));
  $("#exportCsv").addEventListener("click", () => {
    const rows = ["date,type,category,account,amount,note"].concat(state.transactions.map((item) =>
      [item.date, item.type, item.category, item.account, item.amount, `"${String(item.note).replaceAll('"', '""')}"`].join(",")
    ));
    download("expense-transactions.csv", rows.join("\n"), "text/csv");
  });
  $("#exportPdf").addEventListener("click", exportExpensePdf);

  $("#importJson").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    state = JSON.parse(await file.text());
    await persistAndRender("Backup imported");
    event.target.value = "";
  });

  $("#importCsv").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const importedTransactions = transactionsFromCsv(await file.text(), file.name);
      if (!importedTransactions.length) {
        throw new Error("No transactions found in this CSV.");
      }

      const existingFingerprints = new Set(state.transactions.map(transactionFingerprint));
      const batchFingerprints = new Set();
      const acceptedTransactions = [];
      let skippedDuplicates = 0;

      importedTransactions.forEach((transaction) => {
        const fingerprint = transactionFingerprint(transaction);
        if (existingFingerprints.has(fingerprint) || batchFingerprints.has(fingerprint)) {
          skippedDuplicates += 1;
          return;
        }
        batchFingerprints.add(fingerprint);
        acceptedTransactions.push(transaction);
      });

      if (!acceptedTransactions.length) {
        showStatus(`Skipped ${skippedDuplicates} duplicate transaction(s). Nothing new to import.`, "error");
        return;
      }

      const categories = new Set(state.categories);
      const accounts = new Set(state.accounts.map((account) => account.name));
      acceptedTransactions.forEach((transaction) => {
        if (!categories.has(transaction.category)) {
          categories.add(transaction.category);
          state.categories.push(transaction.category);
        }
        if (!accounts.has(transaction.account)) {
          accounts.add(transaction.account);
          state.accounts.push({ id: crypto.randomUUID(), name: transaction.account, openingBalance: 0 });
        }
      });
      state.transactions = state.transactions.concat(acceptedTransactions);
      const importedCount = acceptedTransactions.length;
      await persistAndRender(
        skippedDuplicates
          ? `${importedCount} imported, ${skippedDuplicates} duplicate(s) skipped`
          : `${importedCount} CSV transactions imported`
      );
    } catch (error) {
      showStatus(error.message, "error");
    } finally {
      event.target.value = "";
    }
  });

  $("#resetData").addEventListener("click", async () => {
    if (apiAvailable) {
      try {
        state = await requestJson(API_RESET, { method: "POST" });
      } catch {
        apiAvailable = false;
        state = createDefaultState();
      }
    } else {
      state = createDefaultState();
    }
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
    renderAll();
    showStatus(apiAvailable ? "Demo data restored" : "Offline demo data restored");
  });
}

async function startApp() {
  $("#todayLabel").textContent = today.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  $("#activeMonth").value = selectedMonth;
  wireEvents();
  try {
    await loadState();
    renderAll();
    showStatus(apiAvailable ? "Connected to local server" : "Running in browser offline mode");
  } catch (error) {
    showStatus(error.message, "error");
  }
}

startApp();

import { firebaseConfig } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  signInAnonymously,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  collection,
  addDoc,
  deleteDoc,
  doc,
  setDoc,
  onSnapshot,
  serverTimestamp,
  enableIndexedDbPersistence,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// ==========================================================
// CONFIG
// ==========================================================
const CATEGORIES = [
  { id: "alimentacao", label: "Alimentação", color: "#D98E3F" },
  { id: "transporte",  label: "Transporte",  color: "#3D7A5B" },
  { id: "lazer",       label: "Lazer",       color: "#C1443C" },
  { id: "casa",        label: "Casa",        color: "#7A6B8F" },
  { id: "saude",       label: "Saúde",       color: "#3E7CB1" },
  { id: "outros",      label: "Outros",      color: "#8a8378" },
];

// ==========================================================
// FIREBASE INIT
// ==========================================================
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

try {
  await enableIndexedDbPersistence(db);
} catch (e) {
  console.warn("Persistência offline não disponível:", e.code);
}

const expensesCol = collection(db, "expenses");
const goalDoc = doc(db, "settings", "weeklyGoal");

// ==========================================================
// STATE
// ==========================================================
let expenses = [];
let weeklyGoal = 0;
let currentWeekStart = getWeekStart(new Date());
let isEditingGoal = false;

// ==========================================================
// DATE HELPERS (semana começa na segunda-feira)
// ==========================================================
function getWeekStart(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay(); // 0 = domingo
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

function getWeekEnd(weekStart) {
  const d = new Date(weekStart);
  d.setDate(d.getDate() + 6);
  return d;
}

function toISODate(date) {
  const d = new Date(date);
  const offset = d.getTimezoneOffset();
  const local = new Date(d.getTime() - offset * 60000);
  return local.toISOString().slice(0, 10);
}

function formatWeekRange(weekStart) {
  const weekEnd = getWeekEnd(weekStart);
  const opts = { day: "2-digit", month: "short" };
  const startStr = weekStart.toLocaleDateString("pt-BR", opts);
  const endStr = weekEnd.toLocaleDateString("pt-BR", opts);
  return `${startStr} — ${endStr}`;
}

function formatEntryDate(isoDate) {
  const [y, m, d] = isoDate.split("-");
  return `${d}/${m}`;
}

function formatCurrency(value) {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

// ==========================================================
// DOM REFS
// ==========================================================
const weekRangeEl = document.getElementById("weekRange");
const prevWeekBtn = document.getElementById("prevWeek");
const nextWeekBtn = document.getElementById("nextWeek");
const todayBtn = document.getElementById("todayBtn");

const goalInput = document.getElementById("goalInput");
const gaugeFill = document.getElementById("gaugeFill");
const spentLabel = document.getElementById("spentLabel");
const pctLabel = document.getElementById("pctLabel");
const categoryBreakdown = document.getElementById("categoryBreakdown");
const totalLabel = document.getElementById("totalLabel");

const expenseForm = document.getElementById("expenseForm");
const descInput = document.getElementById("descInput");
const amountInput = document.getElementById("amountInput");
const categoryInput = document.getElementById("categoryInput");
const dateInput = document.getElementById("dateInput");

const entryList = document.getElementById("entryList");
const entryCount = document.getElementById("entryCount");
const emptyState = document.getElementById("emptyState");

const toast = document.getElementById("toast");
const syncStatus = document.getElementById("syncStatus");
const syncLabel = document.getElementById("syncLabel");

// ==========================================================
// INIT
// ==========================================================
function init() {
  CATEGORIES.forEach((cat) => {
    const opt = document.createElement("option");
    opt.value = cat.id;
    opt.textContent = cat.label;
    categoryInput.appendChild(opt);
  });

  dateInput.value = toISODate(new Date());

  prevWeekBtn.addEventListener("click", () => shiftWeek(-1));
  nextWeekBtn.addEventListener("click", () => shiftWeek(1));
  todayBtn.addEventListener("click", () => {
    currentWeekStart = getWeekStart(new Date());
    render();
  });

  goalInput.addEventListener("focus", () => { isEditingGoal = true; });
  goalInput.addEventListener("change", async () => {
    isEditingGoal = false;
    weeklyGoal = parseFloat(goalInput.value) || 0;
    try {
      await setDoc(goalDoc, { value: weeklyGoal });
    } catch (e) {
      console.error("Erro ao salvar meta:", e);
      showToast("não foi possível salvar a meta");
    }
  });

  expenseForm.addEventListener("submit", handleAddExpense);

  window.addEventListener("online", updateConnectionUI);
  window.addEventListener("offline", updateConnectionUI);
  updateConnectionUI();

  render();
  connectToFirebase();
}

function updateConnectionUI() {
  const online = navigator.onLine;
  syncStatus.classList.toggle("online", online);
  syncStatus.classList.toggle("offline", !online);
  syncLabel.textContent = online ? "sincronizado" : "sem conexão";
}

// ==========================================================
// FIREBASE CONNECTION
// ==========================================================
function connectToFirebase() {
  onAuthStateChanged(auth, (user) => {
    if (user) {
      updateConnectionUI();
      listenToExpenses();
      listenToGoal();
    } else {
      signInAnonymously(auth).catch((e) => {
        console.error("Erro ao autenticar:", e);
        syncLabel.textContent = "erro de conexão";
        syncStatus.classList.add("offline");
      });
    }
  });
}

function listenToExpenses() {
  onSnapshot(
    expensesCol,
    (snapshot) => {
      expenses = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      render();
    },
    (error) => {
      console.error("Erro ao ler lançamentos:", error);
      showToast("erro ao sincronizar lançamentos");
    }
  );
}

function listenToGoal() {
  onSnapshot(
    goalDoc,
    (snap) => {
      weeklyGoal = snap.exists() ? snap.data().value : 0;
      if (!isEditingGoal) {
        goalInput.value = weeklyGoal > 0 ? weeklyGoal.toFixed(2) : "";
      }
      renderSummary();
    },
    (error) => {
      console.error("Erro ao ler meta:", error);
    }
  );
}

function shiftWeek(direction) {
  const d = new Date(currentWeekStart);
  d.setDate(d.getDate() + direction * 7);
  currentWeekStart = d;
  render();
}

// ==========================================================
// EXPENSE ACTIONS
// ==========================================================
async function handleAddExpense(e) {
  e.preventDefault();

  const desc = descInput.value.trim();
  const amount = parseFloat(amountInput.value);
  const category = categoryInput.value;
  const date = dateInput.value;

  if (!desc || !amount || amount <= 0 || !date) {
    showToast("preencha os campos corretamente");
    return;
  }

  const submitBtn = expenseForm.querySelector(".btn-add");
  submitBtn.disabled = true;

  try {
    await addDoc(expensesCol, {
      desc,
      amount,
      category,
      date,
      createdAt: serverTimestamp(),
    });

    const addedDate = new Date(date + "T00:00:00");
    currentWeekStart = getWeekStart(addedDate);

    expenseForm.reset();
    dateInput.value = toISODate(new Date());
    descInput.focus();

    showToast("gasto lançado ✓");
  } catch (err) {
    console.error("Erro ao lançar gasto:", err);
    showToast("não foi possível lançar. tente de novo");
  } finally {
    submitBtn.disabled = false;
  }
}

async function deleteExpense(id) {
  try {
    await deleteDoc(doc(db, "expenses", id));
    showToast("lançamento removido");
  } catch (err) {
    console.error("Erro ao remover gasto:", err);
    showToast("não foi possível remover");
  }
}

// ==========================================================
// DERIVED DATA
// ==========================================================
function getExpensesForCurrentWeek() {
  const weekEnd = getWeekEnd(currentWeekStart);
  const startISO = toISODate(currentWeekStart);
  const endISO = toISODate(weekEnd);
  return expenses
    .filter((exp) => exp.date >= startISO && exp.date <= endISO)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

function getCategoryInfo(id) {
  return CATEGORIES.find((c) => c.id === id) || CATEGORIES[CATEGORIES.length - 1];
}

// ==========================================================
// RENDER
// ==========================================================
function render() {
  weekRangeEl.textContent = formatWeekRange(currentWeekStart);
  renderSummary();
  renderEntries();
}

function renderSummary() {
  const weekExpenses = getExpensesForCurrentWeek();
  const total = weekExpenses.reduce((sum, exp) => sum + exp.amount, 0);

  totalLabel.textContent = formatCurrency(total);
  spentLabel.textContent = `${formatCurrency(total)} gastos`;

  if (weeklyGoal > 0) {
    const pct = Math.min(100, Math.round((total / weeklyGoal) * 100));
    gaugeFill.style.width = pct + "%";
    gaugeFill.classList.toggle("over", total > weeklyGoal);
    pctLabel.textContent = total > weeklyGoal
      ? `${Math.round((total / weeklyGoal) * 100)}% (acima da meta)`
      : `${pct}%`;
  } else {
    gaugeFill.style.width = "0%";
    gaugeFill.classList.remove("over");
    pctLabel.textContent = "defina uma meta";
  }

  const totalsByCategory = {};
  weekExpenses.forEach((exp) => {
    totalsByCategory[exp.category] = (totalsByCategory[exp.category] || 0) + exp.amount;
  });

  categoryBreakdown.innerHTML = "";
  const activeCategories = CATEGORIES
    .map((cat) => ({ ...cat, total: totalsByCategory[cat.id] || 0 }))
    .filter((cat) => cat.total > 0)
    .sort((a, b) => b.total - a.total);

  if (activeCategories.length === 0) {
    const li = document.createElement("li");
    li.className = "cat-empty";
    li.textContent = "sem gastos registrados nessa semana";
    categoryBreakdown.appendChild(li);
  } else {
    activeCategories.forEach((cat) => {
      const li = document.createElement("li");
      li.className = "cat-row";
      li.innerHTML = `
        <span class="cat-name">${cat.label}</span>
        <span class="cat-leader"></span>
        <span class="cat-value">${formatCurrency(cat.total)}</span>
      `;
      categoryBreakdown.appendChild(li);
    });
  }
}

function renderEntries() {
  const weekExpenses = getExpensesForCurrentWeek();

  entryList.innerHTML = "";
  entryCount.textContent = weekExpenses.length;

  if (weekExpenses.length === 0) {
    emptyState.classList.add("visible");
    return;
  }
  emptyState.classList.remove("visible");

  weekExpenses.forEach((exp) => {
    const cat = getCategoryInfo(exp.category);
    const li = document.createElement("li");
    li.className = "entry-row";
    li.innerHTML = `
      <span class="entry-cat-dot" style="background:${cat.color}"></span>
      <div class="entry-main">
        <div class="entry-desc">${escapeHtml(exp.desc)}</div>
        <div class="entry-meta">${cat.label} · ${formatEntryDate(exp.date)}</div>
      </div>
      <div class="entry-amount">${formatCurrency(exp.amount)}</div>
      <button class="entry-delete" aria-label="Remover lançamento" data-id="${exp.id}">✕</button>
    `;
    entryList.appendChild(li);
  });

  entryList.querySelectorAll(".entry-delete").forEach((btn) => {
    btn.addEventListener("click", () => deleteExpense(btn.dataset.id));
  });
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// ==========================================================
// TOAST
// ==========================================================
let toastTimeout;
function showToast(message) {
  clearTimeout(toastTimeout);
  toast.textContent = message;
  toast.classList.add("show");
  toastTimeout = setTimeout(() => toast.classList.remove("show"), 2200);
}

// ==========================================================
// SERVICE WORKER
// ==========================================================
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((err) => {
      console.warn("Service worker não registrado:", err);
    });
  });
}

init();

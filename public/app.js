// Lune Invoice Studio — front end.
//
// Data model in Firestore (nothing is stored on the device):
//   users/{uid}/settings/main    payment details + next invoice number
//   users/{uid}/invoices/{num}   one document per invoice, id = its
//                                number, e.g. "LLH-0001"
// A signed-in user can only reach their own documents (firestore.rules).

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, collection, setDoc, getDoc, deleteDoc, onSnapshot,
  query, orderBy, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { LOGO_DATA_URI } from "./logo.js";

// ---------- Constants ----------

const DESCRIPTION_PRESETS = [
  "One-to-one Maths tuition, online",
  "One-to-one English tuition, online",
  "One-to-one Science tuition, online",
  "11+ Maths tuition",
  "11+ English tuition",
  "11+ Non-Verbal Reasoning tuition",
  "SATs preparation (Year 6)",
  "IGCSE Maths tuition",
  "IGCSE English tuition",
  "Group tuition session",
  "Homework club",
  "Assessment and feedback session",
  "Trial lesson"
];
const CUSTOM = "__custom__";

const CURRENCIES = {
  GBP: { symbol: "£" },
  USD: { symbol: "$" },
  NGN: { symbol: "₦" }
};

const DEFAULT_SETTINGS = {
  bankName: "Wema Bank",
  accountName: "Lune Learning Hub",
  accountNumber: "0127542540",
  sortCode: "",
  nextNumber: 1
};

const PHONE = "+234 902 674 8500";
const EMAIL = "lunelearninghub@gmail.com";
const HANDLE = "@lunelearninghub";

// Inline SVG brand icons (stroke style, drawn on a 24x24 grid).
const svgIcon = (inner) =>
  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0a1c3e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const ICONS = {
  whatsapp: svgIcon('<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/><g transform="translate(5.6,5.4) scale(0.54)"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></g>'),
  email: svgIcon('<path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/>'),
  instagram: svgIcon('<rect x="2" y="2" width="20" height="20" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/>'),
  tiktok: svgIcon('<path d="M14.5 3v11.2"/><circle cx="10.8" cy="17.4" r="3.7"/><path d="M14.5 3c.7 2.9 2.6 4.8 5.7 5.4"/>'),
  facebook: svgIcon('<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>')
};

// ---------- Firebase ----------

const configReady = !String(firebaseConfig.apiKey).startsWith("REPLACE");
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const $ = (id) => document.getElementById(id);
let currentUser = null;
let settings = { ...DEFAULT_SETTINGS };
let unsubscribeHistory = null;

// Form state. `number` is the invoice number currently on screen;
// `savedNumber` is the last number written to Firestore (null if the
// on-screen invoice has never been saved); `dirty` tracks edits since.
const form = {
  number: "LLH-0001",
  savedNumber: null,
  dirty: true
};

$("brand-logo").src = LOGO_DATA_URI;
$("signin-logo").src = LOGO_DATA_URI;
if (!configReady) $("config-note").classList.remove("hidden");

// ---------- Helpers ----------

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const fmtNum = (n) => "LLH-" + String(n).padStart(4, "0");

function fmtMoney(amount, currency) {
  const sym = (CURRENCIES[currency] || CURRENCIES.GBP).symbol;
  return sym + Number(amount || 0).toLocaleString("en-GB", {
    minimumFractionDigits: 2, maximumFractionDigits: 2
  });
}

function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d)) return iso;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

function todayIso(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

let toastTimer = null;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 3400);
}

// ---------- Auth ----------

$("sign-in-btn").addEventListener("click", async () => {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (err) {
    alert("Sign-in failed: " + err.message);
  }
});

$("sign-out-btn").addEventListener("click", () => signOut(auth));

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  $("signed-out-view").classList.toggle("hidden", !!user);
  $("app-view").classList.toggle("hidden", !user);
  $("user-area").classList.toggle("hidden", !user);
  if (user) {
    $("user-name").textContent = user.displayName || user.email;
    $("user-photo").src = user.photoURL || "";
    await loadSettings();
    resetForm();
    watchHistory();
  } else if (unsubscribeHistory) {
    unsubscribeHistory();
    unsubscribeHistory = null;
  }
});

// ---------- Tabs ----------

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    ["invoice", "history", "settings"].forEach((name) => {
      $("tab-" + name).classList.toggle("hidden", name !== btn.dataset.tab);
    });
    if (btn.dataset.tab === "invoice") requestAnimationFrame(fitPreview);
  });
});

// ---------- Firestore: settings ----------

const settingsDoc = () => doc(db, "users", currentUser.uid, "settings", "main");
const invoiceDoc = (number) => doc(db, "users", currentUser.uid, "invoices", number);
const invoicesCol = () => collection(db, "users", currentUser.uid, "invoices");

async function loadSettings() {
  try {
    const snap = await getDoc(settingsDoc());
    if (snap.exists()) {
      settings = { ...DEFAULT_SETTINGS, ...snap.data() };
    } else {
      settings = { ...DEFAULT_SETTINGS };
      await setDoc(settingsDoc(), { ...settings, updatedAt: serverTimestamp() });
    }
  } catch (err) {
    console.error("loadSettings", err);
    settings = { ...DEFAULT_SETTINGS };
  }
  fillSettingsForm();
}

function fillSettingsForm() {
  $("s-bank").value = settings.bankName || "";
  $("s-account-name").value = settings.accountName || "";
  $("s-account-number").value = settings.accountNumber || "";
  $("s-sort-code").value = settings.sortCode || "";
  $("s-next-number").value = settings.nextNumber || 1;
}

$("settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  settings = {
    bankName: $("s-bank").value.trim(),
    accountName: $("s-account-name").value.trim(),
    accountNumber: $("s-account-number").value.trim(),
    sortCode: $("s-sort-code").value.trim(),
    nextNumber: Math.max(1, parseInt($("s-next-number").value, 10) || 1)
  };
  try {
    await setDoc(settingsDoc(), { ...settings, updatedAt: serverTimestamp() }, { merge: true });
    $("settings-note").textContent = "Saved.";
    if (form.savedNumber === null) {
      form.number = fmtNum(settings.nextNumber);
      update();
    }
    toast("Payment details saved");
  } catch (err) {
    $("settings-note").textContent = "Could not save: " + err.message;
  }
});

// ---------- Form: learners & items ----------

function learnerRow(name = "", cls = "") {
  const row = document.createElement("div");
  row.className = "learner-row";
  row.innerHTML = `
    <div><label>Learner name</label><input type="text" class="l-name" maxlength="60" placeholder="e.g. Mae-Mae" value="${esc(name)}"></div>
    <div><label>Class / Year</label><input type="text" class="l-class" maxlength="30" placeholder="e.g. Year 5" value="${esc(cls)}"></div>
    <button type="button" class="btn-remove" title="Remove learner">&times;</button>`;
  row.querySelector(".btn-remove").addEventListener("click", () => {
    if ($("learners-list").children.length <= 1) {
      toast("An invoice needs at least one learner");
      return;
    }
    row.remove();
    markDirty();
  });
  return row;
}

function itemRow(data = {}) {
  const desc = data.description ?? DESCRIPTION_PRESETS[0];
  const isCustom = !DESCRIPTION_PRESETS.includes(desc);
  const row = document.createElement("div");
  row.className = "item-row";
  const options = DESCRIPTION_PRESETS.map((p) =>
    `<option value="${esc(p)}" ${!isCustom && p === desc ? "selected" : ""}>${esc(p)}</option>`).join("");
  row.innerHTML = `
    <div class="item-grid">
      <div><label>Description</label>
        <select class="i-desc">${options}<option value="${CUSTOM}" ${isCustom ? "selected" : ""}>Custom description...</option></select>
      </div>
      <div><label>Hours</label><input type="number" class="i-hours" min="0" step="0.5" value="${data.hours ?? 1}"></div>
      <div><label>Rate</label><input type="number" class="i-rate" min="0" step="0.01" value="${data.rate ?? 5}"></div>
    </div>
    <input type="text" class="i-custom custom-desc ${isCustom ? "" : "hidden"}" maxlength="120"
           placeholder="Type your own description" value="${isCustom ? esc(desc) : ""}">
    <div class="learner-pick hidden"><label>Learner</label><select class="i-learner"></select></div>
    <div class="item-foot">
      <button type="button" class="btn-remove" title="Remove item">&times; Remove</button>
      <span class="item-amount"></span>
    </div>`;
  row.querySelector(".i-desc").addEventListener("change", () => {
    row.querySelector(".i-custom").classList.toggle("hidden", row.querySelector(".i-desc").value !== CUSTOM);
    markDirty();
  });
  row.querySelector(".btn-remove").addEventListener("click", () => {
    if ($("items-list").children.length <= 1) {
      toast("An invoice needs at least one line item");
      return;
    }
    row.remove();
    markDirty();
  });
  if (Number.isInteger(data.learnerIndex)) row.dataset.learnerIndex = String(data.learnerIndex);
  return row;
}

$("add-learner-btn").addEventListener("click", () => {
  $("learners-list").appendChild(learnerRow());
  markDirty();
});
$("add-item-btn").addEventListener("click", () => {
  $("items-list").appendChild(itemRow());
  markDirty();
});
$("invoice-form").addEventListener("input", markDirty);
$("invoice-form").addEventListener("change", markDirty);

function markDirty() {
  form.dirty = true;
  syncLearnerPickers();
  update();
}

// Keep each item's learner dropdown in step with the learners list.
function syncLearnerPickers() {
  const learners = readLearners();
  const multi = learners.length > 1;
  document.querySelectorAll(".item-row").forEach((row) => {
    const pick = row.querySelector(".learner-pick");
    const sel = row.querySelector(".i-learner");
    pick.classList.toggle("hidden", !multi);
    if (multi) {
      const wanted = row.dataset.learnerIndex !== undefined
        ? parseInt(row.dataset.learnerIndex, 10)
        : (sel.value === "" ? 0 : parseInt(sel.value, 10));
      sel.innerHTML = learners.map((l, i) =>
        `<option value="${i}" ${i === wanted ? "selected" : ""}>${esc(l.name || "Learner " + (i + 1))}</option>`).join("");
      row.dataset.learnerIndex = String(sel.selectedIndex);
    }
  });
}

// ---------- Read the form ----------

function readLearners() {
  return [...document.querySelectorAll(".learner-row")].map((row) => ({
    name: row.querySelector(".l-name").value.trim(),
    cls: row.querySelector(".l-class").value.trim()
  }));
}

function readItems() {
  const multi = readLearners().length > 1;
  return [...document.querySelectorAll(".item-row")].map((row) => {
    const sel = row.querySelector(".i-desc").value;
    const description = sel === CUSTOM
      ? row.querySelector(".i-custom").value.trim()
      : sel;
    const hours = parseFloat(row.querySelector(".i-hours").value) || 0;
    const rate = parseFloat(row.querySelector(".i-rate").value) || 0;
    const learnerIndex = multi
      ? parseInt(row.querySelector(".i-learner").value || "0", 10)
      : 0;
    return { description, hours, rate, learnerIndex, amount: hours * rate, row };
  });
}

function readInvoice() {
  const learners = readLearners();
  const items = readItems().map(({ row, ...rest }) => rest);
  const total = items.reduce((s, i) => s + i.amount, 0);
  return {
    number: form.number,
    issueDate: $("f-issue").value,
    dueDate: $("f-due").value,
    billedTo: $("f-billed").value.trim(),
    learners,
    currency: $("f-currency").value,
    items,
    total
  };
}

// ---------- Preview ----------

function update() {
  const inv = readInvoice();
  $("invoice-number-badge").textContent = inv.number;
  $("form-total").textContent = fmtMoney(inv.total, inv.currency);

  document.querySelectorAll(".item-row").forEach((row, i) => {
    const items = readItems();
    row.querySelector(".item-amount").textContent = fmtMoney(items[i].amount, inv.currency);
  });

  const multi = inv.learners.length > 1;
  const learnersLine = inv.learners.length
    ? "Learners: " + inv.learners.map((l) =>
        esc(l.name || "Learner") + (l.cls ? ` (${esc(l.cls)})` : "")).join(", ")
    : "";

  const rows = inv.items.map((it) => {
    const tag = multi
      ? `<span class="inv-tag">${esc(inv.learners[it.learnerIndex]?.name || "")}</span>`
      : "";
    return `<tr>
      <td>${esc(it.description) || "&nbsp;"}${tag}</td>
      <td class="r">${it.hours % 1 === 0 ? it.hours.toFixed(0) : it.hours}</td>
      <td class="r">${fmtMoney(it.rate, inv.currency)}</td>
      <td class="r amt">${fmtMoney(it.amount, inv.currency)}</td>
    </tr>`;
  }).join("");

  let subtotals = "";
  if (multi) {
    subtotals = `<div class="inv-subtotals">` + inv.learners.map((l, i) => {
      const s = inv.items.filter((it) => it.learnerIndex === i).reduce((a, it) => a + it.amount, 0);
      return `<div>${esc(l.name || "Learner " + (i + 1))}: <strong>${fmtMoney(s, inv.currency)}</strong></div>`;
    }).join("") + `</div>`;
  }

  const payRows = [
    ["Bank", settings.bankName],
    ["Account name", settings.accountName],
    settings.sortCode ? ["Sort code", settings.sortCode] : null,
    ["Account number", settings.accountNumber],
    ["Reference", inv.number]
  ].filter(Boolean).map(([k, v]) =>
    `<div class="inv-pay-row"><span class="k">${esc(k)}:</span><span class="v">${esc(v)}</span></div>`).join("");

  $("invoice-preview").innerHTML = `
    <div class="inv-header">
      <div class="inv-brand">
        <img class="inv-logo" src="${LOGO_DATA_URI}" alt="">
        <div>
          <div class="inv-name">LUNE LEARNING HUB</div>
          <div class="inv-motto">STEADY PROGRESS</div>
          <div class="inv-tagline">Online one-to-one tuition &nbsp;|&nbsp; Maths and English</div>
        </div>
      </div>
      <div class="inv-title">
        <div class="inv-word">INVOICE</div>
        <div class="inv-no">No. ${esc(inv.number)}</div>
      </div>
    </div>
    <div class="inv-body">
      <div class="inv-meta">
        <div><div class="inv-lab">ISSUE DATE</div><div class="inv-val">${esc(fmtDate(inv.issueDate))}</div></div>
        <div><div class="inv-lab">DUE DATE</div><div class="inv-val">${esc(fmtDate(inv.dueDate))}</div></div>
        <div><div class="inv-lab">BILLED TO</div><div class="inv-val">${esc(inv.billedTo)}</div></div>
      </div>
      ${learnersLine ? `<div class="inv-learners">${learnersLine}</div>` : ""}
      <hr class="inv-rule">
      <table class="inv-table">
        <thead><tr><th>DESCRIPTION</th><th class="r">HOURS</th><th class="r">RATE</th><th class="r">AMOUNT</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${subtotals}
      <div class="inv-total"><span class="t-lab">TOTAL DUE</span><span class="t-amt">${fmtMoney(inv.total, inv.currency)}</span></div>
      <div class="inv-pay">
        <div>
          <h4>PAYMENT DETAILS</h4>
          <div class="inv-pay-box">
            <div class="p-head">Please pay by bank transfer:</div>
            ${payRows}
          </div>
        </div>
        <div>
          <div class="inv-thanks">Thank you for learning<br>with Lune Learning Hub.</div>
          <div class="inv-questions">Questions about this invoice?<br>Message us on WhatsApp or email<br>and we will sort it out quickly.</div>
        </div>
      </div>
      <div class="inv-footer">
        <hr class="rule">
        <div class="inv-foot-row">
          <span class="inv-foot-item">${ICONS.whatsapp} ${PHONE}</span>
          <span class="inv-foot-item">${ICONS.email} ${EMAIL}</span>
          <span class="inv-foot-item">${ICONS.instagram} ${ICONS.tiktok} ${ICONS.facebook} ${HANDLE}</span>
        </div>
      </div>
    </div>`;
  fitPreview();
}

// Scale the fixed-width A4 preview to fit its panel.
function fitPreview() {
  const wrap = $("preview-scale-wrap");
  const node = $("invoice-preview");
  if (!wrap || !node) return;
  const scale = Math.min(1, wrap.clientWidth / 794);
  node.style.transform = `scale(${scale})`;
  wrap.style.height = (node.offsetHeight * scale) + "px";
}
window.addEventListener("resize", fitPreview);

// ---------- Save / history ----------

async function ensureSaved() {
  const inv = readInvoice();
  if (!form.dirty && form.savedNumber === inv.number) return inv;
  const payload = { ...inv, updatedAt: serverTimestamp() };
  if (form.savedNumber !== inv.number) payload.createdAt = serverTimestamp();
  await setDoc(invoiceDoc(inv.number), payload, { merge: true });
  form.savedNumber = inv.number;
  form.dirty = false;
  const n = parseInt(inv.number.replace("LLH-", ""), 10);
  if (!isNaN(n) && n >= (settings.nextNumber || 1)) {
    settings.nextNumber = n + 1;
    await setDoc(settingsDoc(), { nextNumber: settings.nextNumber, updatedAt: serverTimestamp() }, { merge: true });
    fillSettingsForm();
  }
  $("form-note").textContent = `Invoice ${inv.number} saved to history.`;
  toast(`Invoice ${inv.number} saved to history`);
  return inv;
}

function watchHistory() {
  if (unsubscribeHistory) unsubscribeHistory();
  const q = query(invoicesCol(), orderBy("createdAt", "desc"));
  unsubscribeHistory = onSnapshot(q, (snap) => {
    const list = $("history-list");
    if (snap.empty) {
      list.innerHTML = `<p class="note">No invoices yet.</p>`;
      return;
    }
    list.innerHTML = "";
    snap.forEach((d) => {
      const inv = d.data();
      const row = document.createElement("div");
      row.className = "history-row";
      const learners = (inv.learners || []).map((l) => l.name).filter(Boolean).join(", ");
      row.innerHTML = `
        <span class="h-num">${esc(inv.number)}</span>
        <span class="h-meta">${esc(fmtDate(inv.issueDate))} &middot; ${esc(inv.billedTo || "")}${learners ? " &middot; " + esc(learners) : ""}</span>
        <span class="h-total">${fmtMoney(inv.total, inv.currency)}</span>
        <button type="button" class="btn h-load">Load</button>
        <button type="button" class="btn h-del">Delete</button>`;
      row.querySelector(".h-load").addEventListener("click", () => loadInvoice(inv));
      row.querySelector(".h-del").addEventListener("click", async () => {
        if (confirm(`Delete invoice ${inv.number}? This cannot be undone.`)) {
          await deleteDoc(invoiceDoc(inv.number));
          toast(`Invoice ${inv.number} deleted`);
        }
      });
      list.appendChild(row);
    });
  }, (err) => console.error("history", err));
}

function loadInvoice(inv) {
  form.number = inv.number;
  form.savedNumber = inv.number;
  $("f-currency").value = inv.currency || "GBP";
  $("f-issue").value = inv.issueDate || "";
  $("f-due").value = inv.dueDate || "";
  $("f-billed").value = inv.billedTo || "";
  $("learners-list").innerHTML = "";
  (inv.learners && inv.learners.length ? inv.learners : [{ name: "", cls: "" }])
    .forEach((l) => $("learners-list").appendChild(learnerRow(l.name, l.cls)));
  $("items-list").innerHTML = "";
  (inv.items && inv.items.length ? inv.items : [{}])
    .forEach((it) => $("items-list").appendChild(itemRow(it)));
  form.dirty = false;
  syncLearnerPickers();
  update();
  document.querySelector('.tab[data-tab="invoice"]').click();
  toast(`Loaded invoice ${inv.number}`);
}

function resetForm() {
  form.number = fmtNum(settings.nextNumber || 1);
  form.savedNumber = null;
  form.dirty = true;
  $("f-currency").value = "GBP";
  $("f-issue").value = todayIso(0);
  $("f-due").value = todayIso(7);
  $("f-billed").value = "";
  $("learners-list").innerHTML = "";
  $("learners-list").appendChild(learnerRow());
  $("items-list").innerHTML = "";
  $("items-list").appendChild(itemRow({ description: DESCRIPTION_PRESETS[0], hours: 1, rate: 5 }));
  $("form-note").textContent = "";
  syncLearnerPickers();
  update();
}

$("new-invoice-btn").addEventListener("click", () => {
  if (form.dirty && form.savedNumber !== form.number &&
      !confirm("This invoice has not been saved. Start a new one anyway?")) return;
  resetForm();
});

// ---------- Export: PNG / PDF / WhatsApp ----------

async function renderInvoiceCanvas() {
  const node = $("invoice-preview");
  const wrap = $("preview-scale-wrap");
  const prevTransform = node.style.transform;
  const prevHeight = wrap.style.height;
  node.style.transform = "none";
  wrap.style.height = "auto";
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  try {
    return await window.html2canvas(node, {
      scale: 3, useCORS: true, backgroundColor: "#fdfcf8", logging: false
    });
  } finally {
    node.style.transform = prevTransform;
    wrap.style.height = prevHeight;
  }
}

function download(url, filename) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

$("download-png-btn").addEventListener("click", async () => {
  try {
    const inv = await ensureSaved();
    const canvas = await renderInvoiceCanvas();
    download(canvas.toDataURL("image/png"), `Invoice-${inv.number}.png`);
  } catch (err) {
    alert("Could not create the image: " + err.message);
  }
});

$("download-pdf-btn").addEventListener("click", async () => {
  try {
    const inv = await ensureSaved();
    const canvas = await renderInvoiceCanvas();
    const img = canvas.toDataURL("image/jpeg", 0.95);
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    pdf.addImage(img, "JPEG", 0, 0, 210, 297);
    pdf.save(`Invoice-${inv.number}.pdf`);
  } catch (err) {
    alert("Could not create the PDF: " + err.message);
  }
});

$("whatsapp-btn").addEventListener("click", async () => {
  try {
    const inv = await ensureSaved();
    const canvas = await renderInvoiceCanvas();
    const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
    const file = new File([blob], `Invoice-${inv.number}.png`, { type: "image/png" });
    const learners = inv.learners.map((l) => l.name).filter(Boolean).join(", ");
    const summary =
      `Invoice ${inv.number} from Lune Learning Hub\n` +
      `Billed to: ${inv.billedTo}\n` +
      (learners ? `Learner(s): ${learners}\n` : "") +
      `Total: ${fmtMoney(inv.total, inv.currency)}\n` +
      `Please pay by bank transfer: ${settings.bankName}, ${settings.accountName}, ${settings.accountNumber}. Reference: ${inv.number}`;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], text: summary, title: `Invoice ${inv.number}` });
    } else {
      download(URL.createObjectURL(blob), `Invoice-${inv.number}.png`);
      window.open("https://wa.me/?text=" + encodeURIComponent(summary), "_blank");
      toast("Image downloaded. Attach it in the WhatsApp chat that just opened.");
    }
  } catch (err) {
    if (err.name !== "AbortError") alert("Could not share: " + err.message);
  }
});

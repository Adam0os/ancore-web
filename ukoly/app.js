// Úkolníček ANCORE na webu (zadání [277]).
//
// Přihlášení Firebase Auth (Google, stejný účet jako v telefonu), data přes
// REST (tasks-cloud.js). Texty úkolů se do stránky vkládají jen jako text
// (textContent), nikdy jako HTML.

import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { FIREBASE } from "./firebase-config.js";
import {
  compareDates, formatDateTime, localNow, newTask, parseDateTime, parseQuickTask,
  sections, stampAfter, toggleTask
} from "./tasks-core.js";
import { createTaskStore } from "./tasks-cloud.js";

const app = initializeApp(FIREBASE);
const auth = getAuth(app);
const store = createTaskStore({
  projectId: FIREBASE.projectId,
  session: async () => {
    const user = auth.currentUser;
    if (!user) throw new Error("Nejsi přihlášený.");
    return { uid: user.uid, idToken: await user.getIdToken() };
  }
});

const $ = (id) => document.getElementById(id);
let tasks = [];
let showDone = false;
let editing = null; // id úkolu, který se právě upravuje

const DAY_NAMES = ["neděle", "pondělí", "úterý", "středa", "čtvrtek", "pátek", "sobota"];

function whenText(dateTime, today) {
  const p = parseDateTime(dateTime);
  if (!p) return "";
  const time = `${p.h}:${String(p.min).padStart(2, "0")}`;
  const diff = compareDates(p.date, today);
  if (diff === 0) return `dnes ${time}`;
  if (diff === 1) return `zítra ${time}`;
  const weekday = DAY_NAMES[new Date(Date.UTC(p.date.y, p.date.m - 1, p.date.d)).getUTCDay()];
  return `${weekday} ${p.date.d}. ${p.date.m}.${p.date.y !== today.y ? ` ${p.date.y}` : ""} ${time}`;
}

function setStatus(text) {
  $("status").textContent = text;
}

async function refresh() {
  try {
    tasks = await store.list();
    setStatus("");
    render();
  } catch (e) {
    setStatus(`Úkoly se nepodařilo načíst: ${e.message}`);
  }
}

/** Zapíše úkoly a hned překreslí; při chybě vrátí stav ze serveru. */
async function save(...changed) {
  for (const t of changed) {
    const i = tasks.findIndex((x) => x.id === t.id);
    if (i >= 0) tasks[i] = t; else tasks.push(t);
  }
  render();
  try {
    await store.save(...changed);
  } catch (e) {
    setStatus(`Změna se neuložila: ${e.message}`);
    await refresh();
  }
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children) if (c !== null && c !== undefined) node.append(c);
  return node;
}

function taskRow(task, today) {
  const p = parseDateTime(task.dateTime);
  const late = task.isScheduled && !task.isCompleted && p && compareDates(p.date, today) < 0;
  const when = !task.isScheduled
    ? "bez dne"
    : (late ? "nestihnuté · " : "") + whenText(task.dateTime, today) + (task.recurrence ? " · opakuje se" : "");

  const body = el("div", { class: "task-body" },
    el("div", { class: `task-title${task.isCompleted ? " done" : ""}` }, `${task.emoji} ${task.title}`),
    el("div", { class: `task-when${late ? " late" : ""}` }, when)
  );

  if (editing === task.id) body.append(editForm(task));

  return el("li", {},
    el("input", {
      type: "checkbox", checked: task.isCompleted, "aria-label": "Splněno",
      onchange: () => {
        const { updated, next, removed } = toggleTask(task, localNow(), tasks);
        save(...[updated, next, removed].filter(Boolean));
      }
    }),
    body,
    !task.isScheduled && !task.isCompleted
      ? el("button", { class: "icon", title: "Na dnes", onclick: () => toToday(task) }, "📅")
      : null,
    el("button", { class: "icon", title: "Upravit", onclick: () => { editing = editing === task.id ? null : task.id; render(); } }, "✏️"),
    el("button", { class: "icon", title: "Smazat", onclick: () => remove(task) }, "🗑")
  );
}

function editForm(task) {
  const p = parseDateTime(task.dateTime);
  const title = el("input", { type: "text", value: task.title, "aria-label": "Název" });
  const date = el("input", { type: "date", value: task.isScheduled ? task.dateTime.slice(0, 10) : "", "aria-label": "Den" });
  const time = el("input", { type: "time", value: p ? `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}` : "09:00", "aria-label": "Čas" });
  const form = el("form", {
    class: "task-edit",
    onsubmit: (e) => {
      e.preventDefault();
      const scheduled = !!date.value;
      const dateTime = scheduled ? `${date.value}T${time.value || "09:00"}` : task.dateTime;
      editing = null;
      save({
        ...task,
        title: title.value.trim() || task.title,
        dateTime,
        isScheduled: scheduled,
        updatedAt: stampAfter(task.updatedAt)
      });
    }
  }, title, date, time,
  el("button", { class: "link", type: "submit" }, "Uložit"),
  el("button", { class: "link", type: "button", onclick: () => { editing = null; render(); } }, "Zrušit"));
  return form;
}

function toToday(task) {
  const now = localNow();
  const h = Math.min(now.h + 1, 23);
  save({
    ...task,
    isScheduled: true,
    dateTime: formatDateTime({ date: now.date, h, min: 0 }),
    updatedAt: stampAfter(task.updatedAt)
  });
}

function remove(task) {
  if (!confirm(`Smazat úkol „${task.title}“?`)) return;
  save({ ...task, deleted: true, updatedAt: stampAfter(task.updatedAt) });
}

function section(title, list, today, emptyText, trailing) {
  const header = el("h2", { class: "section" }, el("span", {}, title), trailing ?? null);
  const ul = el("ul", { class: "tasks" });
  if (!list.length) ul.append(el("li", { class: "empty" }, emptyText));
  for (const t of list) ul.append(taskRow(t, today));
  return [header, ul];
}

function render() {
  const now = localNow();
  const s = sections(tasks, now.date);
  const lists = $("lists");
  lists.replaceChildren(
    ...section("Dnes", s.today, now.date, "Na dnes nemáš nic."),
    ...(s.upcoming.length ? section("Nadcházející", s.upcoming, now.date) : []),
    ...section("Někdy", s.backlog, now.date, "Úkoly bez dne."),
    ...section(
      "Splněné", showDone ? s.done.slice(0, 50) : [], now.date,
      showDone ? "Nic splněného." : `${s.done.length} skrytých`,
      el("button", { class: "link", onclick: () => { showDone = !showDone; render(); } }, showDone ? "Skrýt" : "Zobrazit")
    )
  );
}

// --- Rychlý zápis ---

$("quick-text").addEventListener("input", (e) => {
  const text = e.target.value;
  if (!text.trim()) { $("preview").innerHTML = "&nbsp;"; return; }
  const r = parseQuickTask(text, localNow());
  $("preview").textContent = `„${r.title}“ → ${r.dateTime ? whenText(formatDateTime(r.dateTime), localNow().date) : "Někdy (bez dne)"}`;
});

$("quick").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("quick-text");
  const text = input.value.trim();
  if (!text) return;
  const r = parseQuickTask(text, localNow());
  input.value = "";
  $("preview").innerHTML = "&nbsp;";
  save(newTask(r.title, r.dateTime, localNow()));
});

// --- Přihlášení ---

$("login").addEventListener("click", async () => {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (e) {
    $("login-error").textContent = `Přihlášení se nepovedlo (${e.code ?? e.message}).`;
  }
});

$("logout").addEventListener("click", () => signOut(auth));

/**
 * Přihlášení MCP serveru pro Clauda: server na tomhle počítači otevře
 * stránku s ?claude=<port>&state=<náhodný kód>. Po výslovném klepnutí se mu
 * pošle obnovovací token – jen na 127.0.0.1, formulářem (ne v adrese).
 */
function claudeRequest() {
  const params = new URLSearchParams(location.search);
  const port = Number(params.get("claude"));
  const state = params.get("state") ?? "";
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  if (!/^[a-f0-9]{32,64}$/.test(state)) return null;
  return { port, state };
}

function showClaude(user) {
  const request = claudeRequest();
  if (!request) return;
  const form = $("claude-form");
  form.action = `http://127.0.0.1:${request.port}/callback`;
  form.elements.state.value = request.state;
  form.elements.refreshToken.value = user.refreshToken;
  $("claude").hidden = false;
  $("claude-cancel").onclick = () => {
    $("claude").hidden = true;
    history.replaceState(null, "", location.pathname);
  };
}

onAuthStateChanged(auth, (user) => {
  $("signed-out").hidden = !!user;
  $("app").hidden = !user;
  $("account").hidden = !user;
  $("claude").hidden = true;
  if (user) {
    $("who").textContent = user.email ?? "";
    showClaude(user);
    refresh();
  } else {
    tasks = [];
  }
});

// Změny z telefonu: při návratu na kartu a jednou za minutu
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && auth.currentUser && !editing) refresh();
});
// Rozepsaná úprava se nepřekresluje – obnovení by text ve formuláři zahodilo
setInterval(() => { if (!document.hidden && auth.currentUser && !editing) refresh(); }, 60000);

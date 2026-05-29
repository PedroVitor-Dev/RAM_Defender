// ================================
// RAM Defender — background.js
// Service Worker principal
// ================================

const STATE = {
  ecoModeEnabled: false,
  focusModeEnabled: false,
  tabData: {},
  totalMemory: 0,
};

// ─── Inicialização ───────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({
    ecoModeEnabled: false,
    focusModeEnabled: false,
    suspendedTabs: [],
    settings: {
      ramAlertThreshold: 80,
      maxTabsAlert: 15,
      autoSuspendMinutes: 30,
    },
  });

  // Alarme principal — atualiza dados a cada 5 segundos
  chrome.alarms.create("ram-defender-tick", { periodInMinutes: 0.083 });

  console.log("[RAM Defender] Instalado e iniciado.");
});

// ─── Tick principal ──────────────────────────────────────────────
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "ram-defender-tick") {
    collectTabData();
    updateBadge();
  }
});

// ─── Coleta dados das abas via chrome.processes ──────────────────
function collectTabData() {
  if (typeof chrome.processes === "undefined") {
    // Fallback: sem API de processos, usa tabs normais
    chrome.tabs.query({}, (tabs) => {
      STATE.tabData = {};
      tabs.forEach((tab) => {
        STATE.tabData[tab.id] = {
          id: tab.id,
          title: tab.title || "Sem título",
          url: tab.url || "",
          favIconUrl: tab.favIconUrl || "",
          active: tab.active,
          audible: tab.audible,
          memoryMB: null, // sem acesso real sem a API
          status: tab.status,
        };
      });
    });
    return;
  }

  chrome.processes.getProcessInfo([], true, (processes) => {
    STATE.tabData = {};
    let total = 0;

    chrome.tabs.query({}, (tabs) => {
      tabs.forEach((tab) => {
        let memoryMB = 0;

        // Associa processo à aba
        for (const pid in processes) {
          const proc = processes[pid];
          if (proc.tabs && proc.tabs.includes(tab.id)) {
            const bytes =
              proc.privateMemory || proc.workingSetSize || 0;
            memoryMB = Math.round(bytes / 1024 / 1024);
            total += memoryMB;
            break;
          }
        }

        STATE.tabData[tab.id] = {
          id: tab.id,
          title: tab.title || "Sem título",
          url: tab.url || "",
          favIconUrl: tab.favIconUrl || "",
          active: tab.active,
          audible: tab.audible,
          memoryMB,
          status: tab.status,
        };
      });

      STATE.totalMemory = total;
    });
  });
}

// ─── Badge com uso total de RAM ──────────────────────────────────
function updateBadge() {
  const total = STATE.totalMemory;

  if (total === 0) {
    chrome.action.setBadgeText({ text: "" });
    return;
  }

  const label = total >= 1000
    ? `${(total / 1024).toFixed(1)}G`
    : `${total}M`;

  const color =
    total > 2000 ? "#ef4444" :
    total > 1000 ? "#f97316" :
    "#22c55e";

  chrome.action.setBadgeText({ text: label });
  chrome.action.setBadgeBackgroundColor({ color });
}

// ─── Mensagens do Popup ──────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {

    case "GET_TAB_DATA":
      sendResponse({
        tabs: Object.values(STATE.tabData),
        totalMemory: STATE.totalMemory,
      });
      break;

    case "SUSPEND_TAB":
      suspendTab(message.tabId);
      sendResponse({ success: true });
      break;

    case "CLOSE_TAB":
      chrome.tabs.remove(message.tabId);
      sendResponse({ success: true });
      break;

    case "FOCUS_TAB":
      chrome.tabs.update(message.tabId, { active: true });
      sendResponse({ success: true });
      break;

    case "TOGGLE_ECO_MODE":
      STATE.ecoModeEnabled = message.enabled;
      chrome.storage.local.set({ ecoModeEnabled: message.enabled });
      broadcastToContentScripts("ECO_MODE_CHANGED", { enabled: message.enabled });
      sendResponse({ success: true });
      break;

    case "TOGGLE_FOCUS_MODE":
      STATE.focusModeEnabled = message.enabled;
      chrome.storage.local.set({ focusModeEnabled: message.enabled });
      applyFocusMode(message.enabled);
      sendResponse({ success: true });
      break;

    case "GET_STATE":
      sendResponse({
        ecoModeEnabled: STATE.ecoModeEnabled,
        focusModeEnabled: STATE.focusModeEnabled,
        totalMemory: STATE.totalMemory,
      });
      break;

    default:
      sendResponse({ error: "Mensagem desconhecida" });
  }

  return true; // mantém canal aberto para async
});

// ─── Suspender aba (descarta sem fechar) ─────────────────────────
function suspendTab(tabId) {
  chrome.tabs.discard(tabId, (tab) => {
    if (chrome.runtime.lastError) {
      console.warn("[RAM Defender] Não foi possível suspender:", chrome.runtime.lastError.message);
    } else {
      console.log(`[RAM Defender] Aba ${tabId} suspensa.`);
    }
  });
}

// ─── Modo Foco: suspende tudo exceto aba ativa ───────────────────
function applyFocusMode(enabled) {
  if (!enabled) return;

  chrome.tabs.query({ active: false }, (tabs) => {
    tabs.forEach((tab) => {
      if (!tab.active && tab.status !== "unloaded") {
        chrome.tabs.discard(tab.id);
      }
    });
  });
}

// ─── Broadcast para content scripts ─────────────────────────────
function broadcastToContentScripts(type, data) {
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach((tab) => {
      chrome.tabs.sendMessage(tab.id, { type, ...data }).catch(() => {});
    });
  });
}

// ─── Listener: nova aba aberta ───────────────────────────────────
chrome.tabs.onCreated.addListener(() => {
  collectTabData();
});

// ─── Listener: aba fechada ───────────────────────────────────────
chrome.tabs.onRemoved.addListener((tabId) => {
  delete STATE.tabData[tabId];
  updateBadge();
});

// ─── Listener: aba atualizada ────────────────────────────────────
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "complete") {
    collectTabData();
  }
});

// Coleta inicial
collectTabData();
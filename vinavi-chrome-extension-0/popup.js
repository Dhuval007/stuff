const state = {
  result: null,
  activeTab: null,
  reportText: ""
};

const elements = {
  refreshButton: document.getElementById("refreshButton"),
  copyButton: document.getElementById("copyButton"),
  copyReportButton: document.getElementById("copyReportButton"),
  downloadButton: document.getElementById("downloadButton"),
  clearButton: document.getElementById("clearButton"),
  statusPanel: document.getElementById("statusPanel"),
  statusDot: document.getElementById("statusDot"),
  statusText: document.getElementById("statusText"),
  patientName: document.getElementById("patientName"),
  patientMeta: document.getElementById("patientMeta"),
  routineCount: document.getElementById("routineCount"),
  mostUsedCount: document.getElementById("mostUsedCount"),
  diagnosisCount: document.getElementById("diagnosisCount"),
  seenAtCount: document.getElementById("seenAtCount"),
  routineList: document.getElementById("routineList"),
  mostUsedList: document.getElementById("mostUsedList"),
  diagnosisList: document.getElementById("diagnosisList"),
  seenAtList: document.getElementById("seenAtList"),
  sourceText: document.getElementById("sourceText"),
  warningList: document.getElementById("warningList"),
  reportPreview: document.getElementById("reportPreview")
};

function callChrome(fn, ...args) {
  return new Promise((resolve, reject) => {
    fn(...args, (response) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }

      resolve(response);
    });
  });
}

function setStatus(message, mode = "idle") {
  elements.statusText.textContent = message;
  elements.statusPanel.dataset.mode = mode;
  elements.statusDot.dataset.mode = mode;
}

function escapeText(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getHostname(url) {
  try {
    return new URL(url).hostname;
  } catch (_error) {
    return url || "Unknown source";
  }
}

function renderMeta(patient) {
  const meta = [
    patient.id ? ["ID", patient.id] : null,
    patient.hospitalId && patient.hospitalId !== patient.id ? ["Hospital", patient.hospitalId] : null,
    patient.age ? ["Age", patient.age] : null,
    patient.gender ? ["Gender", patient.gender] : null,
    patient.birthDate ? ["DOB", patient.birthDate] : null,
    patient.category ? ["Category", patient.category] : null
  ].filter(Boolean);

  elements.patientMeta.innerHTML = meta.length
    ? meta.map(([label, value]) => `<span><b>${escapeText(label)}</b>${escapeText(value)}</span>`).join("")
    : "<span><b>STATUS</b>No identifiers detected</span>";
}

function itemList(items, emptyText, renderItem) {
  if (!items || !items.length) {
    return `<div class="empty">${escapeText(emptyText)}</div>`;
  }

  return items.map(renderItem).join("");
}

function renderMedication(item) {
  return `
    <div class="data-item">
      <strong>${escapeText(item.name)}</strong>
      <span>${escapeText(item.detail || item.source || "")}</span>
    </div>
  `;
}

function renderMostUsed(item) {
  const examples = item.examples && item.examples.length
    ? `<span>${escapeText(item.examples[0])}</span>`
    : "";

  return `
    <div class="data-item with-count">
      <div>
        <strong>${escapeText(item.name)}</strong>
        ${examples}
      </div>
      <em>${item.count}</em>
    </div>
  `;
}

function renderDiagnosis(item) {
  return `
    <div class="data-item">
      <strong>${escapeText(item.label)}</strong>
      <span>${escapeText(item.detail || item.source || "")}</span>
    </div>
  `;
}

function renderSeenAt(item) {
  const primary = [item.facility, item.department, item.professional, item.date]
    .filter(Boolean)
    .join(" / ");
  const labelValue = item.label && item.value ? `${item.label}: ${item.value}` : "";
  const title = primary || labelValue || item.detail || "Visit context";

  return `
    <div class="data-item">
      <strong>${escapeText(title)}</strong>
      <span>${escapeText(item.detail || item.source || "")}</span>
    </div>
  `;
}

function renderWarnings(warnings) {
  elements.warningList.innerHTML = warnings && warnings.length
    ? warnings.map((warning) => `<span>${escapeText(warning)}</span>`).join("")
    : "";
}

function createClinicalReport(result) {
  const patient = result.patient || {};
  const page = result.page || {};
  const lines = [];
  const patientLabel = patient.name || "Patient";
  const idLabel = patient.id || patient.hospitalId || "ID not detected";

  lines.push("AALA Patient Data Check");
  lines.push(`Patient: ${patientLabel}`);
  lines.push(`ID: ${idLabel}`);
  if (patient.age || patient.birthDate || patient.gender) {
    lines.push(`Demographics: ${[patient.age, patient.gender, patient.birthDate].filter(Boolean).join(" / ")}`);
  }
  lines.push(`Source: ${getHostname(page.url)}${page.title ? ` - ${page.title}` : ""}`);
  lines.push(`Checked: ${page.checkedAt ? new Date(page.checkedAt).toLocaleString() : "Unknown"}`);
  lines.push("");

  lines.push("Routine medications:");
  if (result.routineMedications?.length) {
    result.routineMedications.forEach((item) => lines.push(`- ${item.name}${item.detail ? ` (${item.detail})` : ""}`));
  } else {
    lines.push("- None detected in visible chart.");
  }
  lines.push("");

  lines.push("Mostly used medications:");
  if (result.mostUsedMedications?.length) {
    result.mostUsedMedications.forEach((item) => lines.push(`- ${item.name} (${item.count} mention${item.count === 1 ? "" : "s"})`));
  } else {
    lines.push("- No repeated medication pattern detected in visible chart.");
  }
  lines.push("");

  lines.push("Diagnoses:");
  if (result.diagnoses?.length) {
    result.diagnoses.forEach((item) => lines.push(`- ${item.label}`));
  } else {
    lines.push("- None detected in visible chart.");
  }
  lines.push("");

  lines.push("Where patient was seen:");
  if (result.seenAt?.length) {
    result.seenAt.forEach((item) => {
      const primary = [item.facility, item.department, item.professional, item.date].filter(Boolean).join(" / ");
      lines.push(`- ${primary || item.value || item.detail || "Visit context detected"}`);
    });
  } else {
    lines.push("- No location/provider detected in visible chart.");
  }

  if (result.warnings?.length) {
    lines.push("");
    lines.push("Warnings:");
    result.warnings.forEach((warning) => lines.push(`- ${warning}`));
  }

  if (result.limitations?.length) {
    lines.push("");
    lines.push("Notes:");
    result.limitations.forEach((note) => lines.push(`- ${note}`));
  }

  return lines.join("\n");
}

function renderResult(result) {
  const patient = result.patient || {};
  const routine = result.routineMedications || [];
  const mostUsed = result.mostUsedMedications || [];
  const diagnoses = result.diagnoses || [];
  const seenAt = result.seenAt || [];

  elements.patientName.textContent = patient.name || "Patient data detected";
  renderMeta(patient);

  elements.routineCount.textContent = routine.length;
  elements.mostUsedCount.textContent = mostUsed.length;
  elements.diagnosisCount.textContent = diagnoses.length;
  elements.seenAtCount.textContent = seenAt.length;

  elements.routineList.innerHTML = itemList(
    routine,
    "No routine medication found in the visible chart.",
    renderMedication
  );
  elements.mostUsedList.innerHTML = itemList(
    mostUsed,
    "No medication usage pattern found in the visible chart.",
    renderMostUsed
  );
  elements.diagnosisList.innerHTML = itemList(
    diagnoses,
    "No diagnosis found in the visible chart.",
    renderDiagnosis
  );
  elements.seenAtList.innerHTML = itemList(
    seenAt,
    "No visit location found in the visible chart.",
    renderSeenAt
  );

  elements.sourceText.textContent = `${getHostname(result.page.url)} - ${result.page.title || "Untitled"} - ${new Date(result.page.checkedAt).toLocaleString()}`;
  renderWarnings(result.warnings || []);
  state.reportText = createClinicalReport(result);
  elements.reportPreview.textContent = state.reportText;
  elements.copyButton.disabled = false;
  elements.copyReportButton.disabled = false;
  elements.downloadButton.disabled = false;
  elements.clearButton.disabled = false;
}

async function getActiveTab() {
  const tabs = await callChrome(chrome.tabs.query, {
    active: true,
    currentWindow: true
  });

  return tabs && tabs[0] ? tabs[0] : null;
}

async function sendScrapeMessage(tabId) {
  return callChrome(chrome.tabs.sendMessage, tabId, {
    type: "AALA_SCRAPE_PATIENT"
  });
}

async function injectContentScript(tabId) {
  await callChrome(chrome.scripting.executeScript, {
    target: { tabId },
    files: ["content.js"]
  });
}

async function scrapeActiveTab() {
  setStatus("Checking active chart...", "loading");
  elements.refreshButton.disabled = true;

  try {
    const tab = await getActiveTab();
    if (!tab || !tab.id) {
      throw new Error("No active tab was found.");
    }

    state.activeTab = tab;
    let response;

    try {
      response = await sendScrapeMessage(tab.id);
    } catch (_error) {
      await injectContentScript(tab.id);
      response = await sendScrapeMessage(tab.id);
    }

    if (!response || !response.ok) {
      throw new Error(response && response.error ? response.error : "Unable to read the active chart.");
    }

    state.result = response.data;
    renderResult(response.data);
    setStatus("Patient data checked. Review before clinical use.", "ready");
  } catch (error) {
    setStatus(error.message || "Unable to check this tab.", "error");
    elements.copyButton.disabled = true;
    elements.copyReportButton.disabled = true;
    elements.downloadButton.disabled = true;
    elements.clearButton.disabled = !state.result;
  } finally {
    elements.refreshButton.disabled = false;
  }
}

async function copyText(text, successMessage) {
  if (!text) {
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    setStatus(successMessage, "ready");
  } catch (_error) {
    setStatus("Clipboard access was blocked.", "error");
  }
}

function copyResult() {
  return copyText(JSON.stringify(state.result, null, 2), "Patient check JSON copied.");
}

function copyReport() {
  return copyText(state.reportText, "Patient check report copied.");
}

function makeDownloadName(result) {
  const patient = result?.patient || {};
  const id = String(patient.id || patient.hospitalId || "patient").replace(/[^A-Za-z0-9_-]+/g, "_");
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
  return `aala-patient-check-${id}-${stamp}.json`;
}

function downloadResult() {
  if (!state.result) {
    return;
  }

  const blob = new Blob([JSON.stringify(state.result, null, 2)], {
    type: "application/json"
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = makeDownloadName(state.result);
  anchor.click();
  URL.revokeObjectURL(url);
  setStatus("Patient check downloaded.", "ready");
}

function clearResult() {
  state.result = null;
  state.reportText = "";
  elements.patientName.textContent = "No patient selected";
  elements.patientMeta.innerHTML = "";
  elements.routineCount.textContent = "0";
  elements.mostUsedCount.textContent = "0";
  elements.diagnosisCount.textContent = "0";
  elements.seenAtCount.textContent = "0";
  elements.routineList.innerHTML = '<div class="empty">No routine medication found in the visible chart.</div>';
  elements.mostUsedList.innerHTML = '<div class="empty">No medication usage pattern found in the visible chart.</div>';
  elements.diagnosisList.innerHTML = '<div class="empty">No diagnosis found in the visible chart.</div>';
  elements.seenAtList.innerHTML = '<div class="empty">No visit location found in the visible chart.</div>';
  elements.sourceText.textContent = "No page checked yet.";
  elements.warningList.innerHTML = "";
  elements.reportPreview.textContent = "No active patient check yet.";
  elements.copyButton.disabled = true;
  elements.copyReportButton.disabled = true;
  elements.downloadButton.disabled = true;
  elements.clearButton.disabled = true;
  setStatus("Cleared local patient check.", "idle");
}

elements.refreshButton.addEventListener("click", scrapeActiveTab);
elements.copyButton.addEventListener("click", copyResult);
elements.copyReportButton.addEventListener("click", copyReport);
elements.downloadButton.addEventListener("click", downloadResult);
elements.clearButton.addEventListener("click", clearResult);

if (typeof chrome === "undefined" || !chrome.tabs || !chrome.scripting) {
  setStatus("Open as a Chrome extension to check a chart.", "idle");
  elements.refreshButton.disabled = true;
} else {
  scrapeActiveTab();
}

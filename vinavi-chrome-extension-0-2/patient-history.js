(() => {
  const API_BASE = "https://vinavi.aasandha.mv/api";
  const EPISODE_INCLUDE =
    "patient,doctor,prescriptions.medicines.preferred-medicine,prescriptions.consumables.preferred-consumable,prescriptions.professional,requested-services.service.service-professions,requested-services.professional,requested-services.documents,diagnoses.icd-code,vitals,vitals.professional,admission,requested-admission,eev-referrals,current-eev-referral,notes.professional,diagnoses.professional,service-provider";

  const FILTERS = [
    {
      key: "lt3",
      label: "Less than 3 months",
      status: "episodes from the last 3 months",
      matches: (date) => date >= monthsAgo(3),
    },
    {
      key: "gt3",
      label: "More than 3 months",
      status: "episodes older than 3 months",
      matches: (date) => date < monthsAgo(3),
    },
    {
      key: "gt6",
      label: "More than 6 months",
      status: "episodes older than 6 months",
      matches: (date) => date < monthsAgo(6),
    },
    {
      key: "gt12",
      label: "More than 1 year",
      status: "episodes older than 1 year",
      matches: (date) => date < monthsAgo(12),
    },
  ];

  const state = {
    cases: [],
    detailCache: new Map(),
    detailToken: 0,
    error: null,
    expanded: true,
    filter: FILTERS[0].key,
    loading: "idle",
    patientId: null,
    patientToken: 0,
    progress: null,
  };

  const nativeFetch = window.fetch.bind(window);
  let root = null;
  let observer = null;
  let renderTimer = null;

  window.fetch = async (...args) => {
    capturePatientFromRequest(args[0]);
    return nativeFetch(...args);
  };

  function init() {
    capturePatientFromLocation();
    ensureRoot();
    render();

    window.addEventListener("hashchange", capturePatientFromLocation);

    observer = new MutationObserver((mutations) => {
      if (
        root &&
        mutations.every((mutation) => root.contains(mutation.target))
      ) {
        return;
      }

      window.clearTimeout(renderTimer);
      renderTimer = window.setTimeout(() => {
        ensureRoot();
        render();
      }, 40);
    });

    const app = document.getElementById("app-container");
    if (app) {
      observer.observe(app, { childList: true, subtree: true });
    }
  }

  function capturePatientFromLocation() {
    const match = window.location.href.match(/\/patients\/([^/?#]+)/);
    if (match) {
      setPatientId(match[1]);
    }
  }

  function capturePatientFromRequest(input) {
    try {
      const rawUrl =
        typeof input === "string" ? input : input && input.url ? input.url : "";
      if (!rawUrl) return;

      const url = new URL(rawUrl, window.location.href);
      if (!url.href.startsWith(API_BASE)) return;

      const casesMatch = url.pathname.match(
        /\/api\/patients\/([^/]+)\/patient-cases$/
      );
      const patientMatch = url.pathname.match(/\/api\/patients\/([^/]+)$/);

      if (casesMatch) {
        setPatientId(casesMatch[1]);
      } else if (patientMatch && patientMatch[1] !== "search") {
        setPatientId(patientMatch[1]);
      }
    } catch (_error) {
      // Ignore URLs we cannot parse.
    }
  }

  function setPatientId(patientId) {
    if (!patientId || state.patientId === patientId) return;

    state.patientId = patientId;
    state.patientToken += 1;
    state.detailToken += 1;
    state.cases = [];
    state.detailCache = new Map();
    state.error = null;
    state.loading = "cases";
    state.progress = null;

    ensureRoot();
    render();
    loadCases(patientId, state.patientToken);
  }

  async function loadCases(patientId, token) {
    try {
      const cases = [];
      let page = 1;
      let lastPage = 1;

      do {
        state.progress = {
          done: page - 1,
          label: "case pages",
          total: lastPage,
        };
        render();

        const payload = await fetchJson(
          `${API_BASE}/patients/${encodeURIComponent(
            patientId
          )}/patient-cases?include=episodes,doctor&page%5Bnumber%5D=${page}&sort=-created_at`
        );

        if (token !== state.patientToken) return;

        const hydrated = hydratePayload(payload);
        cases.push(...asArray(hydrated.data));

        lastPage = Number(payload.meta && payload.meta.last_page) || page;
        state.cases = cases;
        state.progress = { done: page, label: "case pages", total: lastPage };
        render();
        page += 1;
      } while (page <= lastPage);

      if (token !== state.patientToken) return;

      state.loading = "details";
      state.progress = null;
      render();
      loadDetailsForCurrentFilter();
    } catch (error) {
      if (token !== state.patientToken) return;
      state.error = error;
      state.loading = "error";
      state.progress = null;
      render();
    }
  }

  function loadDetailsForCurrentFilter() {
    const token = state.detailToken + 1;
    state.detailToken = token;
    loadDetails(token);
  }

  async function loadDetails(token) {
    const episodes = getFilteredEpisodes();
    const missing = episodes.filter((episode) => !state.detailCache.has(episode.id));

    if (missing.length === 0) {
      state.loading = "ready";
      state.progress = null;
      render();
      return;
    }

    state.loading = "details";
    state.progress = { done: 0, label: "episodes", total: missing.length };
    render();

    try {
      let done = 0;
      await runWithLimit(missing, 4, async (episode) => {
        if (token !== state.detailToken) return;
        const detail = await fetchEpisodeDetail(episode.id);
        if (token !== state.detailToken) return;
        state.detailCache.set(episode.id, detail);
        done += 1;
        state.progress = { done, label: "episodes", total: missing.length };
        render();
      });

      if (token !== state.detailToken) return;
      state.loading = "ready";
      state.progress = null;
      render();
    } catch (error) {
      if (token !== state.detailToken) return;
      state.error = error;
      state.loading = "error";
      state.progress = null;
      render();
    }
  }

  async function fetchJson(url) {
    const response = await nativeFetch(url);
    if (!response.ok) {
      throw new Error(
        `Could not fetch patient history, ${response.status} ${response.statusText}`
      );
    }
    return response.json();
  }

  async function fetchEpisodeDetail(episodeId) {
    const payload = await fetchJson(
      `${API_BASE}/episodes/${encodeURIComponent(
        episodeId
      )}?include=${EPISODE_INCLUDE}`
    );
    return hydratePayload(payload).data;
  }

  function hydratePayload(payload) {
    if (!payload) return { data: null, meta: null };
    const included = {};

    asArray(payload.included).forEach((resource) => {
      if (!resource || !resource.type || !resource.id) return;
      if (!included[resource.type]) included[resource.type] = {};
      included[resource.type][resource.id] = resource;
    });

    return {
      data: hydrateData(payload.data, included, 0),
      meta: payload.meta || null,
    };
  }

  function hydrateData(data, included, depth) {
    if (data === null || data === undefined) return data;
    if (Array.isArray(data)) {
      return data.map((item) => hydrateResource(item, included, depth));
    }
    return hydrateResource(data, included, depth);
  }

  function hydrateResource(resource, included, depth) {
    if (!resource || typeof resource !== "object") return resource;

    const full =
      resource.type &&
      resource.id &&
      included[resource.type] &&
      included[resource.type][resource.id]
        ? included[resource.type][resource.id]
        : resource;

    const hydrated = { ...full };
    if (!full.relationships || depth > 4) return hydrated;

    hydrated.relationships = Object.keys(full.relationships).reduce(
      (relationships, key) => {
        const relationship = full.relationships[key];
        relationships[key] = {
          ...relationship,
          data: hydrateData(relationship ? relationship.data : null, included, depth + 1),
        };
        return relationships;
      },
      {}
    );

    return hydrated;
  }

  function getFilteredEpisodes() {
    const filter = getCurrentFilter();
    const episodesById = new Map();

    state.cases.forEach((patientCase) => {
      const episodes = asArray(
        patientCase.relationships &&
          patientCase.relationships.episodes &&
          patientCase.relationships.episodes.data
      );

      episodes.forEach((episode) => {
        if (!episode || !episode.id) return;

        const date = getBestDate(
          episode.attributes && episode.attributes.visited_on,
          episode.attributes && episode.attributes.created_at,
          patientCase.attributes && patientCase.attributes.created_at
        );

        if (!date || !filter.matches(date)) return;

        episodesById.set(String(episode.id), {
          date,
          episode,
          id: String(episode.id),
          patientCase,
        });
      });
    });

    return Array.from(episodesById.values()).sort((left, right) => right.date - left.date);
  }

  function buildSummary() {
    const episodes = getFilteredEpisodes();
    const episodeDates = new Map(episodes.map((episode) => [episode.id, episode.date]));
    const medicationMap = new Map();
    const diagnosisMap = new Map();
    let loadedEpisodeCount = 0;

    episodes.forEach((episode) => {
      const detail = state.detailCache.get(episode.id);
      if (!detail) return;
      loadedEpisodeCount += 1;

      const episodeDate =
        getBestDate(
          detail.attributes && detail.attributes.visited_on,
          detail.attributes && detail.attributes.created_at
        ) || episodeDates.get(episode.id);

      asArray(
        detail.relationships &&
          detail.relationships.prescriptions &&
          detail.relationships.prescriptions.data
      ).forEach((prescription) => {
        const prescribedAt =
          getBestDate(prescription.attributes && prescription.attributes.created_at) ||
          episodeDate;

        asArray(
          prescription.relationships &&
            prescription.relationships.medicines &&
            prescription.relationships.medicines.data
        ).forEach((medicine) => {
          const name = getMedicineName(medicine);
          if (!name) return;

          const key = normalizeKey(name);
          const current =
            medicationMap.get(key) ||
            createSummaryItem(name, prescribedAt, getInstructions(medicine));

          current.count += 1;
          current.latestDate = getLatestDate(current.latestDate, prescribedAt);
          addUnique(current.instructions, getInstructions(medicine));
          medicationMap.set(key, current);
        });
      });

      asArray(
        detail.relationships &&
          detail.relationships.diagnoses &&
          detail.relationships.diagnoses.data
      ).forEach((diagnosis) => {
        const diagnosisInfo = getDiagnosisInfo(diagnosis);
        if (!diagnosisInfo.name) return;

        const key = normalizeKey(`${diagnosisInfo.code} ${diagnosisInfo.name}`);
        const current =
          diagnosisMap.get(key) ||
          createSummaryItem(diagnosisInfo.name, episodeDate, diagnosisInfo.remarks);

        current.code = diagnosisInfo.code;
        current.count += 1;
        current.latestDate = getLatestDate(current.latestDate, episodeDate);
        addUnique(current.instructions, diagnosisInfo.remarks);
        diagnosisMap.set(key, current);
      });
    });

    return {
      diagnoses: sortSummaryItems(Array.from(diagnosisMap.values())),
      episodeCount: episodes.length,
      loadedEpisodeCount,
      medications: sortSummaryItems(Array.from(medicationMap.values())),
    };
  }

  function createSummaryItem(name, latestDate, instructions) {
    const item = {
      code: "",
      count: 0,
      instructions: [],
      latestDate: latestDate || null,
      name,
    };
    addUnique(item.instructions, instructions);
    return item;
  }

  function sortSummaryItems(items) {
    return items.sort((left, right) => {
      if (right.count !== left.count) return right.count - left.count;
      return (right.latestDate || 0) - (left.latestDate || 0);
    });
  }

  function getMedicineName(medicine) {
    if (!medicine || !medicine.attributes) return "";

    const preferred =
      medicine.relationships &&
      medicine.relationships["preferred-medicine"] &&
      medicine.relationships["preferred-medicine"].data;

    if (preferred && preferred.attributes) {
      return compactJoin([
        preferred.attributes.preparation,
        preferred.attributes.name,
        preferred.attributes.strength,
      ]);
    }

    return medicine.attributes.name || "";
  }

  function getInstructions(medicine) {
    return medicine && medicine.attributes ? medicine.attributes.instructions || "" : "";
  }

  function getDiagnosisInfo(diagnosis) {
    const attributes = diagnosis && diagnosis.attributes ? diagnosis.attributes : {};
    const relationshipIcd =
      diagnosis &&
      diagnosis.relationships &&
      diagnosis.relationships["icd-code"] &&
      diagnosis.relationships["icd-code"].data &&
      diagnosis.relationships["icd-code"].data.attributes;
    const icd = attributes["icd-code"] || relationshipIcd || {};
    const code = icd.code || "";
    const title = icd.title || attributes.name || "";

    return {
      code,
      name: compactJoin([code, title]),
      remarks: attributes.remarks || "",
    };
  }

  function render() {
    ensureRoot();
    if (!root) return;

    const mount = findPatientMount();
    root.hidden = !state.patientId || !mount;
    if (root.hidden) return;

    const filter = getCurrentFilter();
    const summary = buildSummary();
    const progress = getProgressText();
    const status = progress
      ? progress
      : `${summary.episodeCount} ${plural(summary.episodeCount, "episode")} in ${filter.status}`;

    root.innerHTML = `
      <section class="patient-history-panel" aria-label="Patient medication and diagnosis history">
        <div class="patient-history-header">
          <div class="patient-history-heading">
            <span class="patient-history-title">Medication and diagnosis history</span>
            <span class="patient-history-status">${escapeHtml(status)}</span>
          </div>
          <div class="patient-history-controls">
            <select class="patient-history-select" title="History filter" data-action="filter">
              ${FILTERS.map(
                (item) =>
                  `<option value="${escapeHtml(item.key)}" ${
                    item.key === state.filter ? "selected" : ""
                  }>${escapeHtml(item.label)}</option>`
              ).join("")}
            </select>
            <button class="patient-history-button" type="button" data-action="refresh">Refresh</button>
            <button class="patient-history-button" type="button" data-action="toggle">${
              state.expanded ? "Hide" : "Show"
            }</button>
          </div>
        </div>
        ${state.expanded ? renderBody(summary) : ""}
      </section>
    `;

    bindControls();
  }

  function renderBody(summary) {
    if (state.error) {
      return `<div class="patient-history-body"><div class="patient-history-message patient-history-error">${escapeHtml(
        state.error.message
      )}</div></div>`;
    }

    if (state.loading === "cases" && state.cases.length === 0) {
      return `<div class="patient-history-body"><div class="patient-history-message">Loading patient cases...</div></div>`;
    }

    if (summary.episodeCount === 0) {
      return `<div class="patient-history-body"><div class="patient-history-message">No dated episodes found for this filter.</div></div>`;
    }

    return `
      <div class="patient-history-body">
        ${renderSection("Medications", summary.medications)}
        ${renderSection("Diagnoses", summary.diagnoses)}
      </div>
    `;
  }

  function renderSection(title, items) {
    return `
      <section class="patient-history-section">
        <div class="patient-history-section-title">
          <span>${escapeHtml(title)}</span>
          <span class="patient-history-count">${items.length} ${plural(items.length, "item")}</span>
        </div>
        ${
          items.length
            ? `<ul class="patient-history-list">${items
                .map(renderSummaryItem)
                .join("")}</ul>`
            : `<div class="patient-history-message">No ${escapeHtml(
                title.toLowerCase()
              )} found in loaded episodes.</div>`
        }
      </section>
    `;
  }

  function renderSummaryItem(item) {
    const details = [];
    if (item.latestDate) details.push(`latest ${formatDate(item.latestDate)}`);
    if (item.instructions.length) details.push(item.instructions.slice(0, 2).join("; "));

    return `
      <li class="patient-history-item">
        <div class="patient-history-item-title">
          <span class="patient-history-item-name">${escapeHtml(item.name)}</span>
          <span class="patient-history-badge">${item.count}x</span>
        </div>
        ${
          details.length
            ? `<div class="patient-history-meta">${escapeHtml(details.join(" | "))}</div>`
            : ""
        }
      </li>
    `;
  }

  function bindControls() {
    const select = root.querySelector('[data-action="filter"]');
    const refresh = root.querySelector('[data-action="refresh"]');
    const toggle = root.querySelector('[data-action="toggle"]');

    if (select) {
      select.addEventListener("change", (event) => {
        state.filter = event.target.value;
        state.error = null;
        if (state.cases.length) loadDetailsForCurrentFilter();
        render();
      });
    }

    if (refresh) {
      refresh.addEventListener("click", () => {
        if (!state.patientId) return;
        state.patientToken += 1;
        state.detailToken += 1;
        state.cases = [];
        state.detailCache = new Map();
        state.error = null;
        state.loading = "cases";
        state.progress = null;
        render();
        loadCases(state.patientId, state.patientToken);
      });
    }

    if (toggle) {
      toggle.addEventListener("click", () => {
        state.expanded = !state.expanded;
        render();
      });
    }
  }

  function ensureRoot() {
    if (!root) {
      root = document.createElement("div");
      root.id = "patient-history-root";
    }

    const mount = findPatientMount();
    if (!mount) return;

    if (root.parentElement !== mount.container || root.nextSibling !== mount.before) {
      mount.container.insertBefore(root, mount.before);
    }
  }

  function findPatientMount() {
    const app = document.getElementById("app-container");
    if (!app) return null;

    const grids = Array.from(app.querySelectorAll("div")).filter((element) =>
      element.style.gridTemplateColumns.includes("200px")
    );
    const episodeGrid = grids[0];
    if (!episodeGrid || !episodeGrid.parentElement) return null;

    return {
      before: episodeGrid,
      container: episodeGrid.parentElement,
    };
  }

  async function runWithLimit(items, limit, worker) {
    let index = 0;
    const workers = Array.from(
      { length: Math.min(limit, items.length) },
      async () => {
        while (index < items.length) {
          const current = items[index];
          index += 1;
          await worker(current);
        }
      }
    );

    await Promise.all(workers);
  }

  function getCurrentFilter() {
    return FILTERS.find((filter) => filter.key === state.filter) || FILTERS[0];
  }

  function getProgressText() {
    if (!state.progress) return "";
    return `Loading ${state.progress.done}/${state.progress.total} ${state.progress.label}`;
  }

  function getBestDate(...values) {
    for (const value of values) {
      const date = parseDate(value);
      if (date) return date;
    }
    return null;
  }

  function parseDate(value) {
    if (!value) return null;
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value;

    const text = String(value).trim();
    if (!text) return null;

    const normalized = text.includes("T") ? text : text.replace(" ", "T");
    const parsed = new Date(normalized);
    if (!Number.isNaN(parsed.getTime())) return parsed;

    const parts = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (!parts) return null;

    const fallback = new Date(Number(parts[3]), Number(parts[2]) - 1, Number(parts[1]));
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }

  function monthsAgo(months) {
    const date = new Date();
    date.setMonth(date.getMonth() - months);
    return date;
  }

  function getLatestDate(left, right) {
    if (!left) return right || null;
    if (!right) return left;
    return right > left ? right : left;
  }

  function formatDate(date) {
    return date.toLocaleDateString(undefined, {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }

  function compactJoin(parts) {
    return parts
      .map((part) => (part === null || part === undefined ? "" : String(part).trim()))
      .filter(Boolean)
      .join(" ");
  }

  function normalizeKey(value) {
    return String(value || "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
  }

  function addUnique(items, value) {
    const text = String(value || "").trim();
    if (text && !items.includes(text)) items.push(text);
  }

  function asArray(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
  }

  function plural(count, word) {
    return count === 1 ? word : `${word}s`;
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();

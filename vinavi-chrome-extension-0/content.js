(() => {
  if (window.__aalaPatientScraperLoaded) {
    return;
  }

  window.__aalaPatientScraperLoaded = true;

  const SECTION_STOP_RX = /\b(patient|diagnos|medication|medicine|prescription|episode|visit|seen|service|provider|notes|examination|investigation|admission|referral|handoff|billing)\b/i;
  const DOSE_RX = /\b\d+(\.\d+)?\s*(mg|mcg|g|gram|grams|ml|l|iu|unit|units|tablet|tablets|tab|tabs|capsule|capsules|cap|caps|sachet|sachets|puff|puffs|drop|drops|ampoule|amp|vial)\b/i;
  const MEDICATION_RX = /\b(medication|medicine|drug|drug name|generic name|brand name|prescription|rx|treatment|active medication|routine medication|tablet|capsule|syrup|injection|cream|ointment|drops|insulin|dose|dosage|frequency|route|sig)\b/i;
  const ROUTINE_RX = /\b(routine|regular|current|long.?term|chronic|repeat|maintenance|home med|usual med|continued|active med)\b/i;
  const DIAGNOSIS_RX = /\b(diagnos|provisional diagnosis|working diagnosis|final diagnosis|clinical diagnosis|icd|condition|problem|impression|assessment)\b/i;
  const SEEN_AT_RX = /\b(seen|seen at|seen by|visited|visited on|visit|episode|facility|hospital|clinic|ward|department|service provider|provider|professional|doctor|consultant|medical officer|location|room|admission|admitted)\b/i;

  function clean(value) {
    return String(value || "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t\r\f\v]+/g, " ")
      .replace(/\s*\n\s*/g, "\n")
      .trim();
  }

  function flatten(value) {
    return clean(value).replace(/\n+/g, " ");
  }

  function shorten(value, limit = 260) {
    const text = flatten(value);
    return text.length > limit ? `${text.slice(0, limit - 1).trim()}...` : text;
  }

  function isVisible(element) {
    if (!element || !(element instanceof Element)) {
      return false;
    }

    const style = window.getComputedStyle(element);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.opacity === "0" ||
      element.getAttribute("aria-hidden") === "true"
    ) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function textOf(element) {
    if (!element || !isVisible(element)) {
      return "";
    }

    return clean(element.innerText || element.textContent || "");
  }

  function uniqueBy(items, keyFn) {
    const seen = new Set();
    const output = [];

    for (const item of items) {
      const key = keyFn(item);
      if (!key || seen.has(key)) {
        continue;
      }

      seen.add(key);
      output.push(item);
    }

    return output;
  }

  function getVisibleLines() {
    const bodyText = clean(document.body ? document.body.innerText : "");
    const lines = bodyText
      .split("\n")
      .map((line) => flatten(line))
      .filter((line) => line.length > 1 && line.length < 360);

    return uniqueBy(lines, (line) => line.toLowerCase()).slice(0, 2500);
  }

  function nearestHeading(element) {
    const caption = element.querySelector("caption");
    const captionText = textOf(caption);
    if (captionText) {
      return captionText;
    }

    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy) {
      const label = document.getElementById(labelledBy);
      const labelText = textOf(label);
      if (labelText) {
        return labelText;
      }
    }

    const ariaLabel = clean(element.getAttribute("aria-label"));
    if (ariaLabel) {
      return ariaLabel;
    }

    let current = element;
    let depth = 0;
    while (current && depth < 5) {
      let sibling = current.previousElementSibling;
      let scans = 0;
      while (sibling && scans < 12) {
        const heading = sibling.matches("h1,h2,h3,h4,h5,h6,[role='heading']")
          ? textOf(sibling)
          : textOf(sibling.querySelector("h1,h2,h3,h4,h5,h6,[role='heading']"));
        if (heading) {
          return heading;
        }

        sibling = sibling.previousElementSibling;
        scans += 1;
      }

      current = current.parentElement;
      depth += 1;
    }

    return "";
  }

  function collectTableRows() {
    const tables = Array.from(document.querySelectorAll("table")).filter(isVisible);
    const rows = [];

    for (const table of tables) {
      const context = shorten(nearestHeading(table), 140);
      const tableRows = Array.from(table.querySelectorAll("tr")).filter(isVisible);
      if (!tableRows.length) {
        continue;
      }

      let headers = Array.from(table.querySelectorAll("thead th"))
        .map(textOf)
        .filter(Boolean);

      let startIndex = 0;
      if (!headers.length) {
        const firstCells = Array.from(tableRows[0].children).filter(isVisible);
        const firstLooksLikeHeader =
          firstCells.some((cell) => cell.tagName.toLowerCase() === "th") ||
          firstCells.every((cell) => flatten(textOf(cell)).length < 60);

        if (firstLooksLikeHeader) {
          headers = firstCells.map(textOf).filter(Boolean);
          startIndex = 1;
        }
      } else if (tableRows[0].closest("thead")) {
        startIndex = 1;
      }

      for (const row of tableRows.slice(startIndex)) {
        const cells = Array.from(row.children)
          .filter(isVisible)
          .map(textOf)
          .filter(Boolean);

        if (!cells.length) {
          continue;
        }

        const map = {};
        cells.forEach((cell, index) => {
          const header = headers[index] || `Column ${index + 1}`;
          map[header] = cell;
        });

        const text = shorten([context, ...headers, ...cells].filter(Boolean).join(" | "), 520);
        rows.push({
          context,
          headers,
          cells,
          map,
          text,
          category: {
            medication: MEDICATION_RX.test(text) || DOSE_RX.test(text),
            routine: ROUTINE_RX.test(text),
            diagnosis: DIAGNOSIS_RX.test(text),
            seenAt: SEEN_AT_RX.test(text)
          }
        });
      }
    }

    return rows;
  }

  function collectKeyValues(lines) {
    const pairs = [];

    for (const line of lines) {
      const colonMatch = line.match(/^(.{2,80}?):\s*(.{1,260})$/);
      if (colonMatch) {
        pairs.push({
          key: flatten(colonMatch[1]).replace(/:$/, ""),
          value: flatten(colonMatch[2]),
          source: line
        });
        continue;
      }

      const spacedMatch = line.match(/^([A-Za-z][A-Za-z /_-]{2,60})\s{2,}(.{1,260})$/);
      if (spacedMatch) {
        pairs.push({
          key: flatten(spacedMatch[1]),
          value: flatten(spacedMatch[2]),
          source: line
        });
      }
    }

    const labelElements = Array.from(document.querySelectorAll("label,dt,th")).filter(isVisible);
    for (const label of labelElements) {
      const key = flatten(textOf(label)).replace(/:$/, "");
      if (!key || key.length > 80) {
        continue;
      }

      const next =
        label.nextElementSibling ||
        (label.parentElement ? label.parentElement.querySelector("dd,td,input,textarea,select") : null);
      let value = "";
      if (next) {
        value = next.matches("input,textarea,select")
          ? clean(next.value)
          : flatten(textOf(next));
      }

      if (value && value.length < 260 && value.toLowerCase() !== key.toLowerCase()) {
        pairs.push({ key, value, source: `${key}: ${value}` });
      }
    }

    return uniqueBy(pairs, (pair) => `${pair.key.toLowerCase()}=${pair.value.toLowerCase()}`);
  }

  function pickPairValue(pairs, keyRx, excludeRx) {
    const pair = pairs.find((candidate) => {
      const key = candidate.key.toLowerCase();
      return keyRx.test(key) && (!excludeRx || !excludeRx.test(key));
    });

    return pair ? pair.value : "";
  }

  function extractPatient(lines, pairs) {
    const patientFlag = textOf(document.getElementById("patientFlag"));
    const urlPatientId = window.location.href.match(/\/patients\/([A-Za-z0-9_-]+)/);
    const patient = {
      name: pickPairValue(pairs, /\bpatient name\b|\bname\b/i, /\b(provider|doctor|professional|service|facility|clinic|ward)\b/i),
      id: pickPairValue(pairs, /\b(patient id|patient no|mrn|record|registration|nid|national identification|identity|hospital id|hospital no|hno)\b/i),
      hospitalId: pickPairValue(pairs, /\b(hospital id|hospital no|hospital number|hno|hn)\b/i),
      age: pickPairValue(pairs, /\bage\b/i),
      gender: pickPairValue(pairs, /\bgender\b|\bsex\b/i),
      birthDate: pickPairValue(pairs, /\bbirth date\b|\bdob\b|\bdate of birth\b/i),
      category: pickPairValue(pairs, /\b(patient category|category|patient type)\b/i)
    };

    if (!patient.id && patient.hospitalId) {
      patient.id = patient.hospitalId;
    }

    if (!patient.name && patientFlag) {
      const flagLines = patientFlag.split("\n").map(flatten).filter(Boolean);
      patient.name = flagLines.find((line) => /[A-Za-z]/.test(line) && !/\b(patient|nid|age|gender)\b/i.test(line)) || "";
    }

    if (!patient.id && urlPatientId) {
      patient.id = urlPatientId[1];
    }

    if (!patient.name) {
      const h1 = Array.from(document.querySelectorAll("h1,h2,[role='heading']"))
        .map(textOf)
        .find((heading) => /\bpatient\b/i.test(heading) && heading.length < 120);
      patient.name = h1 || "";
    }

    return patient;
  }

  function valueFromMap(map, keyRx) {
    const entry = Object.entries(map).find(([key]) => keyRx.test(key));
    return entry ? flatten(entry[1]) : "";
  }

  function trimMedicationCandidate(value) {
    let text = flatten(value)
      .replace(/^[*-]\s*/, "")
      .replace(/^(routine|regular|current|long.?term|active|home|usual)?\s*(medication|medicine|drug|prescription|rx)\s*:?\s*/i, "")
      .replace(/\b(add|edit|delete|view|open|print|search|filter|create account|secure access)\b.*$/i, "")
      .trim();

    const doseIndex = text.search(DOSE_RX);
    if (doseIndex > 2) {
      text = text.slice(0, doseIndex).trim();
    }

    text = text
      .split(/\s+-\s+|\s+\|\s+|,/)[0]
      .replace(/\s{2,}/g, " ")
      .trim();

    if (
      text.length < 3 ||
      text.length > 90 ||
      !/[A-Za-z]/.test(text) ||
      /\b(diagnos|facility|clinic|service provider|visited|doctor|consultant|birth|gender|patient)\b/i.test(text) ||
      /^(medication|medicine|drug|prescription|dose|dosage|frequency|route)$/i.test(text)
    ) {
      return "";
    }

    return text;
  }

  function canonicalMedicationName(value) {
    return flatten(value)
      .toLowerCase()
      .replace(DOSE_RX, " ")
      .replace(/\b(od|bd|bid|tds|tid|qid|qds|daily|night|morning|evening|before|after|meal|meals|oral|po|iv|im|sc|subcut|route|dose|dosage|frequency|duration|day|days|week|weeks|month|months|tablet|tablets|tab|tabs|capsule|capsules|cap|caps|syrup|injection|cream|ointment|drops)\b/g, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function medicationFromRow(row) {
    const byHeader =
      valueFromMap(row.map, /\b(medication|medicine|drug|item|generic|brand|name|prescription)\b/i) ||
      valueFromMap(row.map, /\bdescription\b/i);
    return trimMedicationCandidate(byHeader || row.cells[0] || row.text);
  }

  function collectSectionItems(lines, headingRx, itemRx, maxLines = 14) {
    const items = [];

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (!headingRx.test(line)) {
        continue;
      }

      const colonValue = line.match(/^.{2,80}?:\s*(.{2,260})$/);
      if (colonValue && itemRx.test(colonValue[1])) {
        items.push({ value: flatten(colonValue[1]), source: line });
      }

      for (let offset = 1; offset <= maxLines && index + offset < lines.length; offset += 1) {
        const next = lines[index + offset];
        if (SECTION_STOP_RX.test(next) && !headingRx.test(next) && offset > 1) {
          break;
        }

        if (itemRx.test(next) || DOSE_RX.test(next)) {
          items.push({ value: next, source: line });
        }
      }
    }

    return uniqueBy(items, (item) => item.value.toLowerCase());
  }

  function extractMedications(lines, tableRows) {
    const routine = [];
    const allMedicationHits = [];

    for (const row of tableRows) {
      if (!row.category.medication) {
        continue;
      }

      const name = medicationFromRow(row);
      if (!name) {
        continue;
      }

      const record = {
        name,
        detail: shorten(row.text, 220),
        source: row.context || "Visible table"
      };

      allMedicationHits.push(record);
      if (row.category.routine || ROUTINE_RX.test(row.context)) {
        routine.push(record);
      }
    }

    const routineSections = collectSectionItems(
      lines,
      new RegExp(`${ROUTINE_RX.source}|${MEDICATION_RX.source}`, "i"),
      new RegExp(`${MEDICATION_RX.source}|${DOSE_RX.source}`, "i")
    );

    for (const item of routineSections) {
      const name = trimMedicationCandidate(item.value);
      if (!name) {
        continue;
      }

      const record = {
        name,
        detail: shorten(item.value, 220),
        source: shorten(item.source, 120) || "Visible section"
      };

      allMedicationHits.push(record);
      if (ROUTINE_RX.test(item.source) || ROUTINE_RX.test(item.value)) {
        routine.push(record);
      }
    }

    for (const line of lines) {
      if (!(MEDICATION_RX.test(line) || DOSE_RX.test(line))) {
        continue;
      }

      const name = trimMedicationCandidate(line);
      if (!name) {
        continue;
      }

      allMedicationHits.push({
        name,
        detail: shorten(line, 220),
        source: "Visible text"
      });
    }

    const grouped = new Map();
    for (const hit of allMedicationHits) {
      const canonical = canonicalMedicationName(hit.name);
      if (!canonical || canonical.length < 3) {
        continue;
      }

      if (!grouped.has(canonical)) {
        grouped.set(canonical, {
          name: hit.name,
          count: 0,
          examples: [],
          sources: new Set()
        });
      }

      const group = grouped.get(canonical);
      group.count += 1;
      if (group.examples.length < 3 && hit.detail) {
        group.examples.push(hit.detail);
      }
      if (hit.source) {
        group.sources.add(hit.source);
      }
    }

    const mostUsed = Array.from(grouped.values())
      .map((group) => ({
        name: group.name,
        count: group.count,
        examples: uniqueBy(group.examples, (example) => example.toLowerCase()),
        source: Array.from(group.sources).slice(0, 3).join(", ")
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 10);

    return {
      routine: uniqueBy(routine, (item) => canonicalMedicationName(item.name)).slice(0, 20),
      mostUsed,
      allMentions: uniqueBy(allMedicationHits, (item) => `${canonicalMedicationName(item.name)}|${item.detail}`)
        .slice(0, 50)
    };
  }

  function trimClinicalItem(value) {
    const text = flatten(value)
      .replace(/^[*-]\s*/, "")
      .replace(/^(diagnosis|diagnoses|condition|problem|impression|assessment|icd)\s*:?\s*/i, "")
      .trim();

    if (
      text.length < 3 ||
      text.length > 180 ||
      !/[A-Za-z]/.test(text) ||
      /^(diagnosis|diagnoses|condition|problem|impression|assessment|icd)$/i.test(text)
    ) {
      return "";
    }

    return text;
  }

  function extractDiagnoses(lines, pairs, tableRows) {
    const diagnoses = [];

    for (const row of tableRows) {
      if (!row.category.diagnosis) {
        continue;
      }

      const label =
        valueFromMap(row.map, /\b(diagnos|condition|problem|impression|assessment|name|description)\b/i) ||
        row.cells.join(" ");
      const cleanLabel = trimClinicalItem(label);
      if (cleanLabel) {
        diagnoses.push({
          label: cleanLabel,
          detail: shorten(row.text, 220),
          source: row.context || "Visible table"
        });
      }
    }

    for (const pair of pairs) {
      if (DIAGNOSIS_RX.test(pair.key)) {
        const label = trimClinicalItem(pair.value);
        if (label) {
          diagnoses.push({
            label,
            detail: shorten(pair.source, 220),
            source: pair.key
          });
        }
      }
    }

    const sectionItems = collectSectionItems(lines, DIAGNOSIS_RX, /[A-Za-z]/, 10);
    for (const item of sectionItems) {
      const label = trimClinicalItem(item.value);
      if (label) {
        diagnoses.push({
          label,
          detail: shorten(item.value, 220),
          source: shorten(item.source, 120)
        });
      }
    }

    return uniqueBy(diagnoses, (item) => item.label.toLowerCase()).slice(0, 20);
  }

  function extractSeenAt(lines, pairs, tableRows) {
    const visits = [];

    for (const row of tableRows) {
      if (!row.category.seenAt || row.category.medication || row.category.diagnosis) {
        continue;
      }

      const facility = valueFromMap(row.map, /\b(service provider|facility|hospital|clinic|provider)\b/i);
      const department = valueFromMap(row.map, /\b(department|ward|location|room|unit)\b/i);
      const professional = valueFromMap(row.map, /\b(professional|doctor|consultant|medical officer|provider|mo)\b/i);
      const date = valueFromMap(row.map, /\b(visited|visit|seen|date|created|episode)\b/i);

      if (facility || department || professional || date || SEEN_AT_RX.test(row.text)) {
        visits.push({
          facility,
          department,
          professional,
          date,
          detail: shorten(row.text, 240),
          source: row.context || "Visible table"
        });
      }
    }

    for (const pair of pairs) {
      if (!SEEN_AT_RX.test(pair.key)) {
        continue;
      }

      visits.push({
        label: pair.key,
        value: pair.value,
        detail: shorten(pair.source, 220),
        source: "Visible field"
      });
    }

    const sectionItems = collectSectionItems(lines, SEEN_AT_RX, /[A-Za-z0-9]/, 8);
    for (const item of sectionItems) {
      visits.push({
        detail: shorten(item.value, 220),
        source: shorten(item.source, 120)
      });
    }

    return uniqueBy(visits, (visit) => {
      return [
        visit.facility,
        visit.department,
        visit.professional,
        visit.date,
        visit.label,
        visit.value,
        visit.detail
      ]
        .filter(Boolean)
        .join("|")
        .toLowerCase();
    }).slice(0, 20);
  }

  function scrapePatientData() {
    const lines = getVisibleLines();
    const pairs = collectKeyValues(lines);
    const tableRows = collectTableRows();
    const patient = extractPatient(lines, pairs);
    const medications = extractMedications(lines, tableRows);
    const diagnoses = extractDiagnoses(lines, pairs, tableRows);
    const seenAt = extractSeenAt(lines, pairs, tableRows);
    const warnings = [];

    if (!lines.length) {
      warnings.push("No visible chart text was detected on this tab.");
    }

    if (!medications.routine.length) {
      warnings.push("Routine medication was not found in visible sections or tables.");
    }

    if (!diagnoses.length) {
      warnings.push("Diagnosis was not found in visible sections or tables.");
    }

    if (!seenAt.length) {
      warnings.push("Visit location or provider was not found in visible sections or tables.");
    }

    return {
      page: {
        title: document.title,
        url: window.location.href,
        checkedAt: new Date().toISOString()
      },
      patient,
      routineMedications: medications.routine,
      mostUsedMedications: medications.mostUsed,
      medicationMentions: medications.allMentions,
      diagnoses,
      seenAt,
      warnings,
      limitations: [
        "This check uses visible page data only. Expand hidden chart sections before scanning if something is missing.",
        "Review extracted data before clinical use."
      ],
      stats: {
        visibleLines: lines.length,
        tableRows: tableRows.length,
        keyValues: pairs.length
      }
    };
  }

  window.__aalaScrapePatientDataForTest = scrapePatientData;

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || message.type !== "AALA_SCRAPE_PATIENT") {
        return false;
      }

      try {
        sendResponse({
          ok: true,
          data: scrapePatientData()
        });
      } catch (error) {
        sendResponse({
          ok: false,
          error: error && error.message ? error.message : "Unable to scrape patient data."
        });
      }

      return true;
    });
  }
})();

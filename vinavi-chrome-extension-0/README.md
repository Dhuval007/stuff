# AALA Patient Data Check Extension

Chrome MV3 extension for authorized patient-data review from the active clinical chart.

## What it does

- Scans the active tab when the clinician clicks the extension.
- Extracts visible patient identifiers, routine medications, mostly used medications, diagnoses, and where the patient was seen.
- Shows a compact AALA-style review popup.
- Copies a human-readable report, copies JSON, or downloads JSON.
- Keeps data local to the popup action. It does not upload data or store PHI in extension storage.

## Use

1. Open `chrome://extensions`.
2. Enable Developer Mode.
3. Choose **Load unpacked** and select this folder:
   `/Users/Fizz/Downloads/vinavi-chrome-extension-0`
4. Open the patient chart page.
5. Click **AALA Patient Data Check**.
6. Review extracted data before clinical use.

## Supported pages

The manifest allows:

- `https://vinavi.aasandha.mv/*`
- `http://localhost/*`
- `https://localhost/*`
- `http://127.0.0.1/*`
- `https://127.0.0.1/*`

Other pages can still be checked after clicking the extension if Chrome grants `activeTab` access, but the intended targets are the clinical chart pages above.

## Notes

- The scan reads visible DOM text and tables. Expand hidden tabs/sections before scanning.
- Mostly used medications are counted from visible medication mentions on the page.
- Missing sections are reported as warnings in the popup.

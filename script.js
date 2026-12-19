/**
 * Job Card Generator
 * Search by job number → build JSON → download multi-page PDF.
 * Same DB will be used; different SQL procedure/query when API is connected.
 */

(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Config: backend API for job card data (procedure ProductionWorkOrderPrint for packaging header)
  // ---------------------------------------------------------------------------
  // file:// (double-click / start index.html) has an empty hostname — treat as local.
  const isLocalHost =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'file:' ||
      !window.location.hostname ||
      /localhost|127\.0\.0\.1|^::1$/i.test(window.location.hostname));
  const CONFIG = {
    apiBaseUrl: isLocalHost ? 'http://localhost:3001/api' : 'https://cdcapi.onrender.com/api',
    useApi: true // when true and apiBaseUrl set, search calls API; 00001/00002 still use sample data
  };

  // Shared PDF layout: same table width and margins for packaging and commercial
  const HEADER_LABEL_FILL = [200, 200, 200]; // background for column headings and field-name cells (darker gray)
  const PDF_LAYOUT = {
    margin: 10,
    tableWidth: 190, // A4 width 210 - 2*margin
    fillColor: HEADER_LABEL_FILL,
    textColor: [0, 0, 0], // black for header/label text (same as field name font color)
    lineColor: [130, 130, 130], // darker borders for all table cells
    col4: {
      0: { cellWidth: 35, fillColor: HEADER_LABEL_FILL },
      1: { cellWidth: 60 },
      2: { cellWidth: 35, fillColor: HEADER_LABEL_FILL },
      3: { cellWidth: 60 }
    },
    col8: {
      0: { cellWidth: 20, fillColor: HEADER_LABEL_FILL },
      1: { cellWidth: 30 },
      2: { cellWidth: 16, fillColor: HEADER_LABEL_FILL },
      3: { cellWidth: 30 },
      4: { cellWidth: 18, fillColor: HEADER_LABEL_FILL },
      5: { cellWidth: 26 },
      6: { cellWidth: 16, fillColor: HEADER_LABEL_FILL },
      7: { cellWidth: 34 }
    },
    col6: {
      0: { cellWidth: 28, fillColor: HEADER_LABEL_FILL },
      1: { cellWidth: 35 },
      2: { cellWidth: 22, fillColor: HEADER_LABEL_FILL },
      3: { cellWidth: 38 },
      4: { cellWidth: 22, fillColor: HEADER_LABEL_FILL },
      5: { cellWidth: 45 }
    },
    footerColWidth: 190 / 3
  };

  let currentJobNumber = '';
  let currentJobType = null; // 'packaging' | 'commercial'
  let currentJobJson = null;

  const $ = (id) => document.getElementById(id);
  const searchBtn = $('searchBtn');
  const jobBookingNoInput = $('jobBookingNo');
  const clientNameInput = $('clientName');
  const salesPersonInput = $('salesPerson');
  const jobDateRangeSelect = $('jobDateRange');
  const customDateRangeGroup = $('customDateRangeGroup');
  const jobDateFromInput = $('jobDateFrom');
  const jobDateToInput = $('jobDateTo');
  const jobStatusSelect = $('jobStatus');
  const minPagesInput = $('minPages');
  const maxPagesInput = $('maxPages');
  const bookSizeInput = $('bookSize');
  const minFormsInput = $('minForms');
  const maxFormsInput = $('maxForms');
  const gpnBelowPctInput = $('gpnBelowPct');
  const databaseSelect = $('database');
  const resultsSection = $('resultsSection');
  const resultsColgroup = $('resultsColgroup');
  const resultsTable = $('resultsTable');
  const resultsThead = $('resultsThead');
  const resultsTbody = $('resultsTbody');
  const resultsTfoot = $('resultsTfoot');
  const resultsActions = $('resultsActions');
  const downloadJobCardBtn = $('downloadJobCardBtn');
  const downloadAndPrintBtn = $('downloadAndPrintBtn');
  const unselectRowBtn = $('unselectRowBtn');
  const selectedJobInfo = $('selectedJobInfo');
  const resultsPlaceholder = $('resultsPlaceholder');
  const resultSection = $('resultSection');
  const messageSection = $('messageSection');
  const messageText = $('messageText');
  const jobTypeBadge = $('jobTypeBadge');
  const jobIdDisplay = $('jobIdDisplay');
  const downloadBtn = $('downloadBtn');
  const viewJsonBtn = $('viewJsonBtn');
  const jsonPreview = $('jsonPreview');
  const jsonContent = $('jsonContent');

  let searchResults = [];
  let selectedSearchRow = null;
  let salesPersonList = [];
  let clientNameFullList = [];
  let bookSizeList = []; // ['210 x 148', ...] most used first
  const clientNameListBox = $('clientNameListBox');
  const salesPersonListBox = $('salesPersonListBox');
  const bookSizeListBox = $('bookSizeListBox');

  let messageHideTimeout = null;
  function showMessage(text, type, autoHideMs) {
    if (messageHideTimeout) { clearTimeout(messageHideTimeout); messageHideTimeout = null; }
    messageSection.classList.remove('hidden');
    messageText.textContent = text;
    messageText.className = 'message ' + (type || '');
    if (autoHideMs > 0) messageHideTimeout = setTimeout(() => { hideMessage(); messageHideTimeout = null; }, autoHideMs);
  }

  function hideMessage() {
    if (messageHideTimeout) { clearTimeout(messageHideTimeout); messageHideTimeout = null; }
    messageSection.classList.add('hidden');
  }

  /** Keep a (wider than its box) dropdown list on screen: if it would run past the right
   *  edge, slide it left just enough. Re-checked when it opens and when its items change. */
  function keepDropdownListOnScreen(listBox) {
    if (!listBox || typeof MutationObserver === 'undefined') return;
    const place = () => {
      listBox.style.left = '';
      if (!listBox.classList.contains('open')) return;
      const rect = listBox.getBoundingClientRect();
      const overflow = rect.right - (window.innerWidth - 8);
      if (overflow > 0) {
        const shift = Math.min(overflow, Math.max(0, rect.left - 8));
        if (shift > 0) listBox.style.left = (-shift) + 'px';
      }
    };
    // only class / item changes are watched, so setting style.left here doesn't loop
    new MutationObserver(place).observe(listBox, { attributes: true, attributeFilter: ['class'], childList: true });
  }

  function renderExcelDropdownList(listBox, items, inputEl) {
    if (!listBox) return;
    listBox.innerHTML = '';
    const list = Array.isArray(items) ? items : [];
    list.forEach((text) => {
      const item = document.createElement('div');
      item.className = 'excel-dropdown-item';
      item.textContent = text;
      item.title = text;
      item.setAttribute('role', 'option');
      item.addEventListener('click', () => {
        if (inputEl) inputEl.value = (text || '').trim();
        listBox.classList.remove('open');
        // let listeners (e.g. the clear "x" button) know the value changed
        if (inputEl) inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      });
      listBox.appendChild(item);
    });
    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'excel-dropdown-item empty';
      empty.textContent = 'No matches';
      empty.setAttribute('role', 'option');
      listBox.appendChild(empty);
    }
  }

  // ---- Clear "x" button inside filter fields ----
  // Shown only while the field has a value; one click clears it (selects go back to "All").

  /**
   * Wrap a filter input/select so a small "x" appears beside its value.
   * opts.defaultValue: value meaning "no filter" ('' for inputs, 'all' for selects)
   * opts.onClear: extra work after clearing; opts.label: for the button's tooltip
   * Returns the wrapper (already in the DOM if the field had a parent).
   */
  function makeClearable(field, opts = {}) {
    const defaultValue = opts.defaultValue != null ? opts.defaultValue : '';
    const wrap = document.createElement('span');
    wrap.className = 'clearable-wrap' + (opts.className ? ' ' + opts.className : '');
    if (field.parentNode) field.parentNode.insertBefore(wrap, field);
    wrap.appendChild(field);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'clear-filter-btn';
    btn.textContent = '×';
    btn.tabIndex = -1; // keyboard users can still clear with Backspace; keeps Tab order on the fields
    btn.title = 'Clear' + (opts.label ? ' ' + opts.label : '');
    btn.setAttribute('aria-label', btn.title);
    wrap.appendChild(btn);

    const isActive = () => {
      if (field.value !== defaultValue) return true;
      return !!(field.validity && field.validity.badInput); // half-typed number, e.g. "-"
    };
    const refresh = () => wrap.classList.toggle('has-value', isActive());
    field.addEventListener('input', refresh);
    field.addEventListener('change', refresh);
    btn.addEventListener('mousedown', e => e.preventDefault()); // don't steal focus / close dropdowns
    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      field.value = defaultValue;
      field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
      if (typeof opts.onClear === 'function') opts.onClear();
      refresh();
    });
    wrap._refreshClear = refresh;
    refresh();
    return wrap;
  }

  /** Re-check every "x" on the page after values were changed from code (e.g. Clear filters). */
  function refreshClearButtons() {
    document.querySelectorAll('.clearable-wrap').forEach(w => {
      if (typeof w._refreshClear === 'function') w._refreshClear();
    });
  }

  function setupClearButtons() {
    const textFields = [
      [jobBookingNoInput, 'Job Booking No'],
      [clientNameInput, 'Client Name', 'has-arrow'],
      [salesPersonInput, 'Sales Person', 'has-arrow'],
      [bookSizeInput, 'Book Size', 'has-arrow'],
      [minPagesInput, 'minimum pages'],
      [maxPagesInput, 'maximum pages'],
      [minFormsInput, 'minimum forms'],
      [maxFormsInput, 'maximum forms'],
      [gpnBelowPctInput, 'GPN %']
    ];
    textFields.forEach(([el, label, className]) => {
      if (el) makeClearable(el, { label, className });
    });
    if (jobDateRangeSelect) {
      makeClearable(jobDateRangeSelect, {
        defaultValue: 'all',
        label: 'Job Date',
        className: 'is-select',
        onClear: () => {
          if (jobDateFromInput) jobDateFromInput.value = '';
          if (jobDateToInput) jobDateToInput.value = '';
        }
      });
    }
    if (jobStatusSelect) makeClearable(jobStatusSelect, { defaultValue: 'all', label: 'Job Status', className: 'is-select' });
  }

  function setupExcelDropdowns() {
    const clientDropdown = $('clientNameDropdown');
    const salesDropdown = $('salesPersonDropdown');
    const bookSizeDropdown = $('bookSizeDropdown');
    const clientArrow = clientDropdown && clientDropdown.querySelector('.excel-dropdown-arrow');
    const salesArrow = salesDropdown && salesDropdown.querySelector('.excel-dropdown-arrow');
    const bookSizeArrow = bookSizeDropdown && bookSizeDropdown.querySelector('.excel-dropdown-arrow');

    function openBookSizeList() {
      if (clientNameListBox) clientNameListBox.classList.remove('open');
      if (salesPersonListBox) salesPersonListBox.classList.remove('open');
      if (bookSizeListBox) {
        // "210x148", "210 X 148" and "210 x 148" all match "210 x 148"
        const q = (bookSizeInput && bookSizeInput.value) ? bookSizeInput.value.toLowerCase().replace(/\s+/g, '') : '';
        const filtered = q ? bookSizeList.filter(s => s.toLowerCase().replace(/\s+/g, '').includes(q)) : bookSizeList;
        renderExcelDropdownList(bookSizeListBox, filtered, bookSizeInput);
        bookSizeListBox.classList.add('open');
      }
    }
    if (bookSizeInput) {
      bookSizeInput.addEventListener('focus', openBookSizeList);
      bookSizeInput.addEventListener('input', () => { if (bookSizeListBox && bookSizeListBox.classList.contains('open')) openBookSizeList(); });
    }
    if (bookSizeArrow) bookSizeArrow.addEventListener('click', () => { if (bookSizeInput) bookSizeInput.focus(); });
    document.addEventListener('click', (e) => {
      if (bookSizeListBox && bookSizeListBox.classList.contains('open') && !bookSizeDropdown.contains(e.target)) bookSizeListBox.classList.remove('open');
    });

    function openClientList() {
      if (salesPersonListBox) salesPersonListBox.classList.remove('open');
      if (bookSizeListBox) bookSizeListBox.classList.remove('open');
      if (clientNameListBox) {
        const q = (clientNameInput && clientNameInput.value) ? clientNameInput.value.trim().toLowerCase() : '';
        const filtered = q ? clientNameFullList.filter(n => (n || '').toLowerCase().includes(q)) : clientNameFullList;
        renderExcelDropdownList(clientNameListBox, filtered, clientNameInput);
        clientNameListBox.classList.add('open');
      }
    }
    function openSalesList() {
      if (clientNameListBox) clientNameListBox.classList.remove('open');
      if (bookSizeListBox) bookSizeListBox.classList.remove('open');
      if (salesPersonListBox) {
        const q = (salesPersonInput && salesPersonInput.value) ? salesPersonInput.value.trim().toLowerCase() : '';
        const names = salesPersonList.map(s => (s.ledgerName || '').trim());
        const filtered = q ? names.filter(n => n.toLowerCase().includes(q)) : names;
        renderExcelDropdownList(salesPersonListBox, filtered, salesPersonInput);
        salesPersonListBox.classList.add('open');
      }
    }

    if (clientNameInput) {
      clientNameInput.addEventListener('focus', openClientList);
      clientNameInput.addEventListener('input', () => { if (clientNameListBox && clientNameListBox.classList.contains('open')) openClientList(); });
    }
    if (salesPersonInput) {
      salesPersonInput.addEventListener('focus', openSalesList);
      salesPersonInput.addEventListener('input', () => { if (salesPersonListBox && salesPersonListBox.classList.contains('open')) openSalesList(); });
    }
    if (clientArrow) clientArrow.addEventListener('click', () => { if (clientNameInput) clientNameInput.focus(); });
    if (salesArrow) salesArrow.addEventListener('click', () => { if (salesPersonInput) salesPersonInput.focus(); });

    document.addEventListener('click', (e) => {
      if (clientNameListBox && clientNameListBox.classList.contains('open') && !clientDropdown.contains(e.target)) clientNameListBox.classList.remove('open');
      if (salesPersonListBox && salesPersonListBox.classList.contains('open') && !salesDropdown.contains(e.target)) salesPersonListBox.classList.remove('open');
    });
  }

  function showResult(type, displayId) {
    hideMessage();
    resultSection.classList.remove('hidden');
    jobTypeBadge.textContent = type === 'packaging' ? 'Packaging' : 'Commercial';
    jobTypeBadge.className = 'job-type-badge ' + type;
    jobIdDisplay.textContent = 'Job: ' + displayId;
  }

  function hideResult() {
    resultSection.classList.add('hidden');
  }

  /** Derive job card type from segment name (e.g. "Commercial" -> commercial, else packaging). */
  function segmentToType(segmentName) {
    return (segmentName || '').toLowerCase().includes('commercial') || (segmentName || '').toLowerCase().includes('books') ? 'commercial' : 'packaging';
  }

  /**
   * Fetch job data. Uses API when CONFIG.useApi and apiBaseUrl set; else sample for 00001/00002.
   * @param {string} jobNumber
   * @param {string} type - 'packaging' | 'commercial'
   * @param {string} [database] - 'KOL' | 'AHM', default KOL
   */
  async function fetchJobData(jobNumber, type, database) {
    const db = database || 'KOL';
    const useSample = jobNumber === '00001' || jobNumber === '00002';

    if (CONFIG.useApi && CONFIG.apiBaseUrl && !useSample) {
      try {
        const url = `${CONFIG.apiBaseUrl}/job-card?jobNumber=${encodeURIComponent(jobNumber)}&type=${encodeURIComponent(type)}&database=${encodeURIComponent(db)}`;
        const res = await fetch(url);
        if (res.status === 404) throw new Error('Job not found');
        if (!res.ok) {
          const errBody = await res.text();
          let msg = 'Job not found';
          try {
            const j = JSON.parse(errBody);
            if (j.message) msg = j.message;
            else if (j.error) msg = j.error;
          } catch (_) {}
          throw new Error(msg);
        }
        return await res.json();
      } catch (e) {
        throw new Error(e.message || 'Failed to load job');
      }
    }

    if (useSample) {
      if (type === 'packaging') return getPackagingSampleData(jobNumber);
      if (type === 'commercial') return getCommercialSampleData(jobNumber);
    }
    throw new Error('Job not found. Use 00001 or 00002 for sample data, or a real job number when API is on.');
  }

  // ---------------------------------------------------------------------------
  // Sample data: Packaging (images 1 & 2 – Job Card + Paper Flow)
  // ---------------------------------------------------------------------------
  // function getPackagingSampleData(jobNumber) {
  //   return {
  //     type: 'packaging',
  //     jobNumber: jobNumber,
  //     displayId: 'J06180_25_26 [1_1]',
  //     qrCode: 'J06180_25_26 [1_1]',
  //     header: {
  //       jobNo: 'J06180_25_26 [1_1]',
  //       soNo: 'SL04795_25_26',
  //       jobDate: '30-Jan-2026',
  //       estNo: '',
  //       delDate: '10-Feb-2026',
  //       quantity: '46000 PCS',
  //       refProductMasterCode: '', // QR placeholder
  //       soQuantity: '46000 PCS'
  //     },
  //     jobInfo: {
  //       jobName: 'RKG PLAY SPP',
  //       clientName: 'Dollar Industries Ltd - Kolkata',
  //       consignee: 'Dollar Industries Ltd - Kolkata',
  //       coordinator: 'Nickita',
  //       category: 'Carton - Side Pasting',
  //       contentName: 'Reverse Tuck In',
  //       jobSizeMm: 'L:130,W:32,H:184,OF:30,PF:30',
  //       salesPerson: 'Sameer Arora',
  //       poNo: '133025689',
  //       poDate: '02-Feb-2026',
  //       jobPriority: 'HIGH',
  //       jobType: 'REPEAT',
  //       plateType: 'Sheet Planning',
  //       productCode: '',
  //       pcCode: 'PC03029_25_26',
  //       refPcCode: '11994',
  //       finishedFormat: 'null',
  //       ups: '8',
  //       paperBy: 'Self',
  //       actualSheets: '5750',
  //       processWaste: '0',
  //       makeReadyWaste: '1',
  //       totalReqSheets: '5751'
  //     },
  //     paperDetails: [
  //       {
  //         itemCode: 'P00913',
  //         itemName: 'Grey Back, 285 GSM, Mehali, NONE, 975x685-',
  //         paperSize: '975 X 685',
  //         totalSheets: '5751',
  //         cutSize: '975x685',
  //         cuts: '1',
  //         finalQty: '5751',
  //         itemWeight: '1094.671'
  //       }
  //     ],
  //     printDetails: {
  //       machineName: 'CD102 - 6L',
  //       printingStyle: 'Single Side',
  //       plateQty: '5',
  //       frontColor: '5 F-INK, PANTONE 7694 C || INK, Process Ink CMYK',
  //       spFrontColor: '',
  //       soiRemark: '',
  //       remark: 'undefined',
  //       specialInstr: '',
  //       jobReference: 'APPROVED SHADE CARD (Text, Dieline as per artwork)',
  //       processSize: '961 X 669',
  //       reverseTuckIn: 'ReverseTuckIn',
  //       onlineCoating: '',
  //       gripperMm: '10- Single Side',
  //       backColor: '',
  //       spBackColor: '',
  //       impressions: '6000'
  //     },
  //     operationDetails: [
  //       { sn: 1, operationName: 'Printing Front Side', scheduleMachineName: 'CD102 - 6L', scheduleQty: '5650', employeeName: '-', proMachineName: 'CD102 - 6L', proQty: '5650', date: '02-Feb-2026', status: 'Complete', remark: 'Old kld' },
  //       { sn: 2, operationName: 'Coating - Aq Gloss', scheduleMachineName: 'CD102 - 6L', scheduleQty: '0', employeeName: '-', proMachineName: 'CD102 - 6L', proQty: '0', date: '', status: 'In Queue', remark: '' },
  //       { sn: 3, operationName: 'Emboss Online', scheduleMachineName: 'Punching Panchla', scheduleQty: '0', employeeName: '-', proMachineName: 'Punching Panchla', proQty: '0', date: '', status: 'In Queue', remark: 'old emboss block' },
  //       { sn: 4, operationName: 'Pasting - Side Pasting', scheduleMachineName: 'DGM Pasting', scheduleQty: '44320', employeeName: '-', proMachineName: 'DGM Pasting', proQty: '44320', date: '03-Feb-2026', status: 'Complete', remark: '' },
  //       { sn: 5, operationName: 'Punching', scheduleMachineName: 'Bobst punching', scheduleQty: '5600', employeeName: '-', proMachineName: 'Bobst punching', proQty: '5600', date: '03-Feb-2026', status: 'Complete', remark: '', toolCode: 'AD00795', refNo: '1032' }
  //     ],
  //     allocatedMaterials: [
  //       { operationName: 'Coating - Aq Gloss', material: 'Aqueous Gloss Varnish', qty: '15.36', unit: 'Kg' }
  //     ],
  //     paperFlow: [
  //       { jobNo: 'J06180_25_26', compName: 'Reverse Tuck In', stage: 'Item Issued', voucherNo: 'IS12196_25_26', voucherDate: '1/31/2026 12:00:00 AM', itemCode: 'P00913', itemName: 'Grey Back, 285 GSM, Mehali, NONE, 975x685', qty: '5751' }
  //     ],
  //     paperFlowHeaderRows: [
  //       { operation: 'Printing Front Side', description: 'Grey Back, 285 GSM, Mehali, NONE, 975x685', qty: '5751', unit: 'Sheet' },
  //       { operation: 'Printing Front Side', description: 'INK, Process Ink CMYK', qty: '15.36', unit: 'Kg' }
  //     ],
  //     footer: {
  //       preparedBy: 'Nickita',
  //       checkedBy: '',
  //       approved: '',
  //       printDateAndTime: '04-Feb-2026 09:40:57 AM',
  //       modifiedDate: '30-Jan-2026 03:25:46 PM'
  //     }
  //   };
  // }

  // ---------------------------------------------------------------------------
  // Sample data: Commercial (images 3 & 4 – Job Docket, parts, paper flow)
  // ---------------------------------------------------------------------------
  // function getCommercialSampleData(jobNumber) {
  //   return {
  //     type: 'commercial',
  //     jobNumber: jobNumber,
  //     displayId: 'J05928_25_26',
  //     header: {
  //       jobDocketNo: 'J05928_25_26',
  //       jobDocketDate: '19-Jan-2026',
  //       orderQty: '5000 PCS',
  //       jobQty: '5000 PCS',
  //       deliveryDate: '24-Jan-2026'
  //     },
  //     generalInfo: {
  //       clientName: 'Aludecor Lamination Pvt Ltd',
  //       jobPriority: 'HIGH',
  //       quotationNo: '3039.0',
  //       jobName: 'MSC Vol. 3 Catalog',
  //       poNo: 'mail Order',
  //       poDate: '19-Jan-2026',
  //       closeSize: 'L:304.8,W:482.6',
  //       itemType: 'COMMERCIAL CATALOGUE HSN 49111020 GST 18%',
  //       executive: 'Netai',
  //       erpCode: '',
  //       salesPerson: 'Sanjay Biswas',
  //       jobCardRemarks: '',
  //       salesOrderRemarks: ''
  //     },
  //     parts: [
  //       {
  //         partName: 'Cover',
  //         qrPlaceholder: true,
  //         closeSize: 'L:304.8,W:482.6',
  //         colour: '4 F',
  //         quantity: '5000 PCS',
  //         paperType: 'FBB, 300 GSM, ITC, 635x965',
  //         sheetsFull: '1854',
  //         kgs: '266.976',
  //         paperBy: 'Self',
  //         cutSize: '512.6x938.4',
  //         sheetsCut: '1854',
  //         machine: 'SM102',
  //         ups: '3',
  //         printingImpressions: 'Form Details:Single Side & Impressions:2000',
  //         operations: [
  //           { sn: 1, operationName: 'Printing Front Side', scheduleMachineName: 'CD102 - 6L', scheduleQty: '1854', employeeName: '-', proMachineName: 'CD102 - 6L', proQty: '1854', date: '24-Jan-2026', status: 'Complete', remark: '' },
  //           { sn: 2, operationName: 'Lamination - BOPP Matt', scheduleMachineName: 'Lamination Panchla', scheduleQty: '1850', employeeName: '-', proMachineName: 'Lamination Panchla', proQty: '1850', date: '31-Jan-2026', status: 'Complete', remark: '' },
  //           { sn: 3, operationName: 'Back to Back Pasting Book Std', scheduleMachineName: 'B2B Pasting Panchla', scheduleQty: '1854', employeeName: '-', proMachineName: 'B2B Pasting Panchla', proQty: '1854', date: '30-Jan-2026', status: 'Complete', remark: '' }
  //         ],
  //         processMaterials: [
  //           { processName: 'Lamination - BOPP Matt', itemName: 'Lamination Adhesive', reqQty: '8.02', allocated: '0', issued: '1', unit: 'Kg' },
  //           { processName: 'Printing Front Side', itemName: 'FBB, 300 GSM, ITC, NONE, 635x965 MM', reqQty: '0', allocated: '0', issued: '1', unit: 'Sheet' },
  //           { processName: 'Printing Front Side', itemName: 'INK, Process Ink CMYK', reqQty: '3.21', allocated: '0', issued: '1', unit: 'Kg' }
  //         ]
  //       },
  //       {
  //         partName: '8 Spread',
  //         qrPlaceholder: true,
  //         closeSize: 'L:457.2,H:292.1,Pages:8',
  //         colour: '4 F',
  //         quantity: '5000 PCS',
  //         paperType: 'FBB, 200 GSM, ITC, 635x966',
  //         sheetsFull: '10812',
  //         kgs: '1286.628',
  //         paperBy: 'Self',
  //         cutSize: '632.2x944.4',
  //         sheetsCut: '10812',
  //         machine: 'SM102',
  //         ups: '4',
  //         printingImpressions: 'Form Details:Sin - 2 & Impressions:10000',
  //         operations: [],
  //         processMaterials: []
  //       },
  //       {
  //         partName: '1 Spread',
  //         qrPlaceholder: true,
  //         closeSize: 'L:292.1,W:457.2',
  //         colour: '4 F',
  //         quantity: '5000 PCS',
  //         paperType: 'FBB, 200 GSM, ITC, 635x966',
  //         sheetsFull: '1428',
  //         kgs: '169.932',
  //         paperBy: 'Self',
  //         cutSize: '630.2x944.4',
  //         sheetsCut: '1428',
  //         machine: 'SM102',
  //         ups: '4',
  //         printingImpressions: 'Form Details:Single Side & Impressions:2000',
  //         operations: [
  //           { sn: 1, operationName: 'Printing Front Side', scheduleMachineName: 'SM102', scheduleQty: '1428', employeeName: '-', proMachineName: 'SM102', proQty: '1428', date: '21-Jan-2026', status: 'Complete', remark: '' },
  //           { sn: 2, operationName: 'Lamination - BOPP Matt', scheduleMachineName: 'Lamination Panchla', scheduleQty: '1380', employeeName: '-', proMachineName: 'Lamination Panchla', proQty: '1380', date: '24-Jan-2026', status: 'Complete', remark: '' },
  //           { sn: 3, operationName: 'Cutting Post', scheduleMachineName: 'Protech', scheduleQty: '0', employeeName: '-', proMachineName: 'Protech', proQty: '0', date: '', status: 'In Queue', remark: '' },
  //           { sn: 4, operationName: 'Back to Back Pasting Book Std', scheduleMachineName: 'B2B Pasting Panchla', scheduleQty: '5712', employeeName: '-', proMachineName: 'B2B Pasting Panchla', proQty: '5712', date: '30-Jan-2026', status: 'Complete', remark: '' }
  //         ],
  //         processMaterials: [
  //           { processName: 'Lamination - BOPP Matt', itemName: 'BOPP Matte, Indian, 902 MM, 12 MICRON', reqQty: '8.93', allocated: '0', issued: '20', unit: 'Kg' },
  //           { processName: 'Lamination - BOPP Matt', itemName: 'Lamination Adhesive', reqQty: '7.44', allocated: '0', issued: '20', unit: 'Kg' },
  //           { processName: 'Printing Front Side', itemName: 'INK, Process Ink CMYK', reqQty: '2.98', allocated: '0', issued: '20', unit: 'Kg' },
  //           { processName: 'Printing Front Side', itemName: 'FBB, 200 GSM, ITC, NONE, 635 X 966 MM', reqQty: '175.19', allocated: '0', issued: '20', unit: 'Sheet' }
  //         ]
  //       }
  //     ],
  //     paperFlow: [
  //       { jobNo: 'J05928_25_26', compName: '1 Spread', stage: 'Item Issued', voucherNo: 'IS11172_25_26', voucherDate: '1/20/2026 12:00:00 AM', itemCode: 'R00255', itemName: '0 BF,FBB,205 GSM, Imported,, 1050 MM, 20', qty: '1050' },
  //       { jobNo: 'J05928_25_26', compName: '8 Spread', stage: 'Item Issued', voucherNo: 'IS11171_25_26', voucherDate: '1/20/2026 12:00:00 AM', itemCode: 'R00255', itemName: '0 BF,FBB,205 GSM, Imported,, 1050 MM, 20', qty: '1700' },
  //       { jobNo: 'J05928_25_26', compName: 'Cover', stage: 'Item Issued', voucherNo: 'IS11174_25_26', voucherDate: '1/20/2026 12:00:00 AM', itemCode: 'R00323', itemName: '0 BF,FBB,295 GSM, Importet - April,, 1092 MM, 1', qty: '1' }
  //     ],
  //     footer: {
  //       preparedBy: '',
  //       checkedBy: '',
  //       approved: '',
  //       printDateAndTime: '04-Feb-2026 09:47:14 AM',
  //       modifiedDate: ''
  //     }
  //   };
  // }

  // ---------------------------------------------------------------------------
  // Helper: Generate QR code as data URL
  // ---------------------------------------------------------------------------
  function generateQRDataURL(text, size = 256) {
    if (!text || typeof qrcode === 'undefined') return null;
    try {
      const qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      const cellSize = Math.floor(size / qr.getModuleCount());
      const canvas = document.createElement('canvas');
      const actualSize = cellSize * qr.getModuleCount();
      canvas.width = actualSize;
      canvas.height = actualSize;
      const ctx = canvas.getContext('2d');
      for (let row = 0; row < qr.getModuleCount(); row++) {
        for (let col = 0; col < qr.getModuleCount(); col++) {
          ctx.fillStyle = qr.isDark(row, col) ? '#000000' : '#ffffff';
          ctx.fillRect(col * cellSize, row * cellSize, cellSize, cellSize);
        }
      }
      return canvas.toDataURL('image/png');
    } catch (e) {
      console.warn('QR generation failed:', e);
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // PDF: Packaging (Page 1 = Job Card, Page 2 = Paper Flow)
  // ---------------------------------------------------------------------------
  function buildPackagingPdf(json) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const margin = PDF_LAYOUT.margin;
    const tableWidth = PDF_LAYOUT.tableWidth;
    let y = 10;
    const font = 'helvetica';
    const fontB = 'helvetica';

    function sectionGap() { return 4; }
    
    // Helper: draw section heading, ensuring it's not orphaned from table
    function drawSectionHeading(title, currentY, alignLeft = false) {
      const pageH = doc.internal.pageSize.getHeight();
      const minSpaceNeeded = 20; // heading + table header + at least 1 row
      if (currentY + minSpaceNeeded > pageH - 10) {
        doc.addPage();
        currentY = 10;
      }
      doc.setFont(fontB, 'bold');
      doc.setFontSize(10);
      if (alignLeft) {
        doc.text(title, margin, currentY);
      } else {
        doc.text(title, pageW / 2, currentY, { align: 'center' });
      }
      return currentY + 5;
    }

    // ----- Gang Jobs (QR table) — job-level, shown once before component blocks -----
    const gangJobs = json.gangJobs || [];
    if (gangJobs.length > 0) {
      doc.setFontSize(10);
      doc.setFont(fontB, 'bold');
      doc.text('GANG JOBS', pageW / 2, y, { align: 'center' });
      y += 6;

      const gangQrDataByRow = gangJobs.map(g => generateQRDataURL(g.jobCardContentNo, 128));
      const gangBody = gangJobs.map((g, idx) => {
        const qrDataURL = gangQrDataByRow[idx];
        return [
          g.jobBookingNo || '-',
          g.quantity || '-',
          g.gangUps || '-',
          qrDataURL ? '' : (g.jobCardContentNo || '-')
        ];
      });

      const gangQrColIndex = 3;
      doc.autoTable({
        startY: y,
        head: [['JobBookingNo', 'Quantity', 'Gang Ups', 'JobCardContentNo (QR)']],
        body: gangBody,
        theme: 'grid',
        headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', valign: 'middle', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
        styles: { fontSize: 7, halign: 'center', valign: 'middle', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth,
        columnStyles: {
          0: { cellWidth: 55 },
          1: { cellWidth: 35 },
          2: { cellWidth: 55 },
          3: { cellWidth: tableWidth - 55 - 35 - 55 }
        },
        didParseCell: function(data) {
          if (data.section === 'body' && data.column.index === gangQrColIndex) {
            data.cell.styles.cellPadding = 1;
            data.cell.styles.minCellHeight = 18;
          }
        },
        didDrawCell: function(data) {
          if (data.section === 'body' && data.column.index === gangQrColIndex) {
            const rowIndex = data.row.index;
            const qrDataURL = gangQrDataByRow[rowIndex];
            if (!qrDataURL) return;

            const padding = 1;
            const cellW = data.cell.width;
            const cellH = data.cell.height;
            const size = Math.max(0, Math.min(cellW, cellH) - padding * 2);
            if (size <= 0) return;

            const x = data.cell.x + (cellW - size) / 2;
            const yy = data.cell.y + (cellH - size) / 2;
            doc.addImage(qrDataURL, 'PNG', x, yy, size, size);
          }
        }
      });

      y = doc.lastAutoTable.finalY + sectionGap();
    }

    // ----- Gang Jobs Paper Details (supplementary table) -----
    const gangPaperDetails = json.gangPaperDetails || [];
    if (gangPaperDetails.length > 0) {
      doc.setFontSize(10);
      doc.setFont(fontB, 'bold');
      doc.text('GANG JOBS PAPER DETAILS', pageW / 2, y, { align: 'center' });
      y += 6;
      doc.autoTable({
        startY: y,
        head: [['Item Code', 'Item Name', 'Paper Size', 'Total Sheets', 'Cut Size', 'Cuts', 'Final Qty', 'Item Weight']],
        body: gangPaperDetails.map(p => [p.itemCode, p.itemName, p.paperSize, p.totalSheets, p.cutSize, p.cuts, p.finalQty, p.itemWeight]),
        theme: 'grid',
        headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
        styles: { fontSize: 7, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth
      });
      y = doc.lastAutoTable.finalY + sectionGap();
    }

    const baseHeader = json.header || {};
    const packagingComponents = (json.components && json.components.length > 0)
      ? json.components
      : [{
          partName: json.jobInfo?.contentName || 'Main',
          jobCardContentNo: json.qrCode || baseHeader.jobNo,
          qrCode: json.qrCode || baseHeader.jobNo,
          header: {
            ...baseHeader,
            jobNo: json.qrCode || baseHeader.jobNo
          },
          jobInfo: json.jobInfo || {},
          paperDetails: json.paperDetails || [],
          printDetails: json.printDetails || {},
          operationDetails: json.operationDetails || [],
          allocatedMaterials: json.allocatedMaterials || []
        }];
    const showComponentHeadings = packagingComponents.length > 1;
    const qrGap = 3;
    const qrWidth = 28;
    const headerTableWidth = tableWidth - qrWidth - qrGap;
    const headerRightMargin = pageW - margin - headerTableWidth;

    function renderPackagingHeaderSection(compHeader, qrCode, startY) {
      doc.setFontSize(14);
      doc.setFont(fontB, 'bold');
      doc.text('JOB CARD', pageW / 2, startY, { align: 'center' });
      let nextY = startY + 8;
      const headerStartY = nextY;
      doc.setFontSize(9);
      doc.setFont(font, 'normal');
      doc.autoTable({
        startY: nextY,
        body: [
          ['Job No.', compHeader.jobNo || '-', 'SO No.', compHeader.soNo || '-', 'Job Date', compHeader.jobDate || '-', 'Est No.', compHeader.estNo || '-'],
          ['Del. Date', compHeader.delDate || '-', 'Quantity', compHeader.quantity || '-', 'Ref Product Master Code', compHeader.refProductMasterCode || '-', 'SO Quantity', compHeader.soQuantity || '-']
        ],
        theme: 'grid',
        styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: headerRightMargin },
        tableWidth: 'auto',
        columnStyles: {
          0: { fillColor: PDF_LAYOUT.fillColor },
          2: { fillColor: PDF_LAYOUT.fillColor },
          4: { fillColor: PDF_LAYOUT.fillColor },
          6: { fillColor: PDF_LAYOUT.fillColor }
        }
      });
      const headerTableHeight = doc.lastAutoTable.finalY - headerStartY;
      if (qrCode) {
        const qrDataURL = generateQRDataURL(qrCode, 128);
        if (qrDataURL) {
          const qrX = margin + headerTableWidth + qrGap;
          const qrY = headerStartY;
          doc.addImage(qrDataURL, 'PNG', qrX, qrY, qrWidth, headerTableHeight);
        }
      }
      return doc.lastAutoTable.finalY + sectionGap();
    }

    function renderPackagingJobInfoTable(ji, startY) {
      const jobInfoLines = [
        ['Job Name', ji.jobName, 'Sales Person', ji.salesPerson],
        ['Client Name', ji.clientName, 'PO No', ji.poNo],
        ['Consignee', ji.consignee, 'PO Date', ji.poDate],
        ['Coordinator', ji.coordinator, 'Job Priority', ji.jobPriority],
        ['Category', ji.category, 'Job Type', ji.jobType],
        ['Content Name', ji.contentName, 'Plate Type', ji.plateType],
        ['Job Size in MM', ji.jobSizeMm, 'Product Code', ji.productCode || '-'],
        ['', '', 'PC Code', ji.pcCode],
        ['', '', 'Ref. PC Code', ji.refPcCode],
        ['Finished Format', ji.finishedFormat || '-', 'Ups', ji.ups],
        ['Paper By', ji.paperBy, 'Actual Sheets', ji.actualSheets],
        ['Process Waste', ji.processWaste, 'Make Ready Waste', ji.makeReadyWaste],
        ['Total Req. Sheets', ji.totalReqSheets, '', '']
      ];
      doc.autoTable({
        startY: startY,
        body: jobInfoLines.map(row => [row[0], row[1], row[2], row[3]]),
        theme: 'grid',
        styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth,
        columnStyles: PDF_LAYOUT.col4
      });
      return doc.lastAutoTable.finalY + sectionGap();
    }

    function renderPackagingPrintDetails(pd, startY) {
      doc.text('PRINT DETAILS', pageW / 2, startY, { align: 'center' });
      let nextY = startY + 6;
      doc.setFont(font, 'normal');
      doc.setFontSize(8);
      const printDetailsRows = [
        ['Machine Name', pd.machineName || '-', 'Printing Style', pd.printingStyle || '-'],
        ['Plate Qty', pd.plateQty || '-', pd.reverseTuckIn ? 'Reverse Tuck In' : '', pd.reverseTuckIn || ''],
        ['Front Color', pd.frontColor || '-', 'Back Color', pd.backColor || '-'],
        ['Sp. Front Color', pd.spFrontColor || '-', 'Sp. Back Color', pd.spBackColor || '-'],
        ['Gripper (MM)', pd.gripperMm || '-', 'Online Coating', pd.onlineCoating || '-'],
        ['Impressions', pd.impressions || '-', 'Process Size', pd.processSize || '-'],
        ['S.O.I. Remark', pd.soiRemark || '-', 'Remark', pd.remark || '-'],
        ['Special Instr.', pd.specialInstr || '-', 'Job Reference', pd.jobReference || '-']
      ];
      doc.autoTable({
        startY: nextY,
        body: printDetailsRows.map(row => [row[0], row[1], row[2], row[3]]),
        theme: 'grid',
        styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth,
        columnStyles: PDF_LAYOUT.col4
      });
      return doc.lastAutoTable.finalY + sectionGap();
    }

    function renderPackagingOperationDetails(operationDetails, sectionTitle, startY) {
      const opBody = [];
      const numCols = 9;
      (operationDetails || []).forEach(op => {
        if (op.toolCode || op.refNo) {
          const toolParts = [
            'ToolCode: ' + (op.toolCode || '-'),
            'Ref No: ' + (op.refNo || '-'),
            'Remark: ' + (op.toolRemark != null ? op.toolRemark : '-')
          ];
          opBody.push([{ content: toolParts.join('   '), colSpan: numCols }]);
        }
        opBody.push([
          op.sn,
          op.operationName,
          op.scheduleMachineName,
          op.scheduleQty,
          op.proMachineName,
          op.proQty,
          op.date || '-',
          op.status,
          op.remark || ''
        ]);
      });
      let nextY = drawSectionHeading(sectionTitle, startY);
      const opStartPage = doc.internal.getCurrentPageInfo().pageNumber;
      doc.autoTable({
        startY: nextY,
        head: [['SN', 'Operation Name', 'Schedule Machine', 'Schedule Qty', 'Pro.Machine', 'Pro. Qty', 'Date', 'Status', 'Remark']],
        body: opBody.length ? opBody : [['-', '-', '-', '-', '-', '-', '-', '-', '-']],
        theme: 'grid',
        headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
        styles: { fontSize: 7, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth,
        didDrawPage: function() {
          const currentPage = doc.internal.getCurrentPageInfo().pageNumber;
          if (currentPage > opStartPage) {
            doc.setFont(fontB, 'bold');
            doc.setFontSize(10);
            doc.text(sectionTitle + ' (Continued)', pageW / 2, 10, { align: 'center' });
          }
        }
      });
      return doc.lastAutoTable.finalY + sectionGap();
    }

    for (let i = 0; i < packagingComponents.length; i++) {
      const comp = packagingComponents[i];
      if (i > 0) {
        doc.addPage();
        y = 10;
      }

      const compHeader = comp.header || {
        ...baseHeader,
        jobNo: comp.jobCardContentNo || comp.qrCode || baseHeader.jobNo
      };
      const compQr = comp.qrCode || comp.jobCardContentNo || compHeader.jobNo;
      y = renderPackagingHeaderSection(compHeader, compQr, y);

      y = renderPackagingJobInfoTable(comp.jobInfo || {}, y);

      doc.setFontSize(10);
      doc.setFont(fontB, 'bold');
      doc.text('PAPER DETAILS', pageW / 2, y, { align: 'center' });
      y += 6;
      const paperRows = (comp.paperDetails || []).map(p => [p.itemCode, p.itemName, p.paperSize, p.totalSheets, p.cutSize, p.cuts, p.finalQty, p.itemWeight]);
      doc.autoTable({
        startY: y,
        head: [['Item Code', 'Item Name', 'Paper Size', 'Total Sheets', 'Cut Size', 'Cuts', 'Final Qty', 'Item Weight']],
        body: paperRows.length ? paperRows : [['-', '-', '-', '-', '-', '-', '-', '-']],
        theme: 'grid',
        headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
        styles: { fontSize: 7, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth
      });
      y = doc.lastAutoTable.finalY + sectionGap();

      y = renderPackagingPrintDetails(comp.printDetails || {}, y);

      const opSectionTitle = showComponentHeadings
        ? 'OPERATION DETAILS - ' + (comp.partName || ('Component ' + (i + 1)))
        : 'OPERATION DETAILS';
      y = renderPackagingOperationDetails(comp.operationDetails || [], opSectionTitle, y);

      const allocSectionTitle = showComponentHeadings
        ? 'ALLOCATED MATERIAL DETAILS - ' + (comp.partName || ('Component ' + (i + 1)))
        : 'ALLOCATED MATERIAL DETAILS';
      y = drawSectionHeading(allocSectionTitle, y);
      const allocStartPage = doc.internal.getCurrentPageInfo().pageNumber;
      const allocRows = (comp.allocatedMaterials || []).map(m => [m.operationName, m.material, m.qty, m.unit]);
      doc.autoTable({
        startY: y,
        head: [['Operation Name', 'Material', 'Qty', 'Unit']],
        body: allocRows.length ? allocRows : [['-', '-', '-', '-']],
        theme: 'grid',
        headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
        styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth,
        didDrawPage: function() {
          const currentPage = doc.internal.getCurrentPageInfo().pageNumber;
          if (currentPage > allocStartPage) {
            doc.setFont(fontB, 'bold');
            doc.setFontSize(10);
            doc.text(allocSectionTitle + ' (Continued)', pageW / 2, 10, { align: 'center' });
          }
        }
      });
      y = doc.lastAutoTable.finalY + sectionGap();
    }

    // ----- Batch Details (below Allocated Material Details, above Paper Flow) -----
    const batchDetails = json.batchDetails || [];
    if (batchDetails.length > 0) {
      y = drawSectionHeading('Batch Details', y);
      const batchStartPage = doc.internal.getCurrentPageInfo().pageNumber;
      doc.autoTable({
        startY: y,
        head: [['Quantity', 'Batch No', 'Mfg Date', 'Exp Date']],
        body: batchDetails.map(b => [b.quantity ?? '', b.batchNo ?? '', b.mfgDate ?? '', b.expDate ?? '']),
        theme: 'grid',
        headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
        styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth,
        didDrawPage: function() {
          const currentPage = doc.internal.getCurrentPageInfo().pageNumber;
          if (currentPage > batchStartPage) {
            doc.setFont(fontB, 'bold');
            doc.setFontSize(10);
            doc.text('Batch Details (Continued)', pageW / 2, 10, { align: 'center' });
          }
        }
      });
      y = doc.lastAutoTable.finalY + sectionGap();
    }

    // ----- Corrugation Details (below Allocated Material Details, only when data present) -----
    const corrugationDetails = json.corrugationDetails || [];
    if (corrugationDetails.length > 0) {
      y = drawSectionHeading('Corrugation Details', y);
      doc.autoTable({
        startY: y,
        head: [['PlyNo', 'Flute', 'Item Code', 'Item Details', 'Dechle Size', 'Cut Size', 'Weight(Gm)', 'Sheets']],
        body: corrugationDetails.map(c => [c.plyNo, c.flute, c.itemCode, c.itemDetails, c.dechleSize, c.cutSize, c.weightGm, c.sheets]),
        theme: 'grid',
        headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
        styles: { fontSize: 7, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth
      });
      y = doc.lastAutoTable.finalY + sectionGap();
    }

    // ----- Paper Flow (same page if space, else new page) -----
    const foot = json.footer;
    y = drawSectionHeading('Paper Flow For Job Card', y);
    const paperFlowStartPage = doc.internal.getCurrentPageInfo().pageNumber;
    doc.autoTable({
      startY: y,
      head: [['Job No.', 'Comp.Name', 'Stage', 'Voucher No.', 'Voucher Date', 'Item Code', 'Item Name', 'Qty']],
      body: json.paperFlow.map(r => [r.jobNo, r.compName, r.stage, r.voucherNo, r.voucherDate, r.itemCode, r.itemName, r.qty]),
      theme: 'grid',
      headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
      styles: { fontSize: 7, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
      margin: { left: margin, right: margin },
      tableWidth: tableWidth,
      didDrawPage: function(data) {
        const currentPage = doc.internal.getCurrentPageInfo().pageNumber;
        if (currentPage > paperFlowStartPage) {
          doc.setFont(fontB, 'bold');
          doc.setFontSize(10);
          doc.text('Paper Flow For Job Card (Continued)', pageW / 2, 10, { align: 'center' });
        }
      }
    });
    y = doc.lastAutoTable.finalY + sectionGap();

    // ----- Delivery Details (below Paper Flow) -----
    y = drawSectionHeading('Delivery Details', y);
    const dd = json.deliveryDetails || {};
    doc.autoTable({
      startY: y,
      head: [['Order Qty', 'Gpn Qty', 'Delivered Qty', 'Delivery Date']],
      body: [[
        dd.orderQty || '-',
        dd.gpnQty || '-',
        dd.deliveredQty || '-',
        dd.deliveryDate || '-'
      ]],
      theme: 'grid',
      headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
      styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
      margin: { left: margin, right: margin },
      tableWidth: tableWidth
    });
    y = doc.lastAutoTable.finalY + sectionGap();

    // ----- Delivery Breakdown (below Delivery Details) -----
    const deliveryBreakdown = json.deliveryBreakdown || [];
    y = drawSectionHeading('Delivery Breakdown', y);
    doc.autoTable({
      startY: y,
      head: [['Voucher No', 'Dispatch Qty', 'Delivery Date']],
      body: deliveryBreakdown.length > 0
        ? deliveryBreakdown.map(r => [
            r.voucherNo || '-',
            r.dispatchQty != null ? String(r.dispatchQty) : '-',
            r.deliverydate || '-'
          ])
        : [['-', '-', '-']],
      theme: 'grid',
      headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
      styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
      margin: { left: margin, right: margin },
      tableWidth: tableWidth
    });
    y = doc.lastAutoTable.finalY + sectionGap();

    // ----- Raw Material QC Details (below Paper Flow, when data present) -----
    const rawMaterialQCDetails = json.rawMaterialQCDetails || [];
    if (rawMaterialQCDetails.length > 0) {
      y = drawSectionHeading('Raw Material QC Details', y);
      const qcStartPage = doc.internal.getCurrentPageInfo().pageNumber;
      doc.autoTable({
        startY: y,
        head: [['QA Date', 'Trans. Detail ID', 'Item Name', 'Voucher No.', 'Audit Date', 'Remarks', 'Overall Status']],
        body: rawMaterialQCDetails.map(r => [
          r.qaDate || '-',
          r.transactionDetailId != null ? String(r.transactionDetailId) : '-',
          r.itemName || '-',
          r.voucherNo || '-',
          r.auditDate || '-',
          r.remarks || '-',
          r.overallStatus || '-'
        ]),
        theme: 'grid',
        headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
        styles: { fontSize: 6, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth,
        didDrawPage: function(data) {
          const currentPage = doc.internal.getCurrentPageInfo().pageNumber;
          if (currentPage > qcStartPage) {
            doc.setFont(fontB, 'bold');
            doc.setFontSize(10);
            doc.text('Raw Material QC Details (Continued)', pageW / 2, 10, { align: 'center' });
          }
        }
      });
      y = doc.lastAutoTable.finalY + sectionGap();
    }

    doc.autoTable({
      startY: y,
      body: [
        ['PREPARED BY - ' + (foot.preparedBy || ''), 'CHECKED BY ' + (foot.checkedBy || ''), 'APPROVED ' + (foot.approved || '')],
        ['Print Date And Time: ' + (foot.printDateAndTime || '-'), '', 'ModifiedDate: ' + (foot.modifiedDate || '-')]
      ],
      theme: 'grid',
      styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
      margin: { left: margin, right: margin },
      tableWidth: tableWidth,
      columnStyles: {
        0: { cellWidth: PDF_LAYOUT.footerColWidth, fillColor: PDF_LAYOUT.fillColor },
        1: { cellWidth: PDF_LAYOUT.footerColWidth, fillColor: PDF_LAYOUT.fillColor },
        2: { cellWidth: PDF_LAYOUT.footerColWidth, fillColor: PDF_LAYOUT.fillColor }
      },
      didParseCell: function (data) {
        if (data.section === 'body' && data.row.index === 1 && data.column.index === 1) {
          data.cell.styles.fillColor = [255, 255, 255];
        }
      }
    });

    return doc;
  }

  // ---------------------------------------------------------------------------
  // PDF: Book / Commercial Job Card (header + job details + per-component sections + paper flow + footer)
  // ---------------------------------------------------------------------------
  function buildCommercialPdf(json) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = PDF_LAYOUT.margin;
    const tableWidth = PDF_LAYOUT.tableWidth;
    let y = 10;
    const font = 'helvetica';
    const fontB = 'helvetica';

    function sectionGap() { return 4; }

    function drawSectionHeading(title, currentY, alignLeft = false) {
      const minSpaceNeeded = 20;
      if (currentY + minSpaceNeeded > pageH - 10) {
        doc.addPage();
        currentY = 10;
      }
      doc.setFont(fontB, 'bold');
      doc.setFontSize(10);
      if (alignLeft) {
        doc.text(title, margin, currentY);
      } else {
        doc.text(title, pageW / 2, currentY, { align: 'center' });
      }
      return currentY + 5;
    }

    // ----- 1. Company name -----
    doc.setFontSize(12);
    doc.setFont(fontB, 'bold');
    doc.text('CDC Printers Pvt. Ltd.', pageW / 2, y, { align: 'center' });
    y += 8;

    // ----- 2. Job Docket header bar (single row: Docket No | Date | Order/Job Qty | Delivery Date) -----
    const h = json.header;
    doc.setFont(font, 'normal');
    doc.setFontSize(8);
    doc.autoTable({
      startY: y,
      body: [[
        'JOB DOCKET NO. ' + (h.jobDocketNo || '-'),
        'JOB DOCKET DATE ' + (h.jobDocketDate || '-'),
        'Order Qty-' + (h.orderQty || '-') + ', Job Qty-' + (h.jobQty || '-'),
        'DELIVERY DATE ' + (h.deliveryDate || '-')
      ]],
      theme: 'grid',
      styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
      margin: { left: margin, right: margin },
      tableWidth: tableWidth,
      columnStyles: {
        0: { cellWidth: tableWidth / 4, fillColor: PDF_LAYOUT.fillColor },
        1: { cellWidth: tableWidth / 4, fillColor: PDF_LAYOUT.fillColor },
        2: { cellWidth: tableWidth / 4, fillColor: PDF_LAYOUT.fillColor },
        3: { cellWidth: tableWidth / 4, fillColor: PDF_LAYOUT.fillColor }
      }
    });
    y = doc.lastAutoTable.finalY + sectionGap();

    // ----- 3. Job details grid (6 columns: label-value pairs, labels gray) -----
    const gi = json.generalInfo;
    const genRows = [
      ['Client Name', gi.clientName || '-', 'Job Priority', gi.jobPriority || '-', 'Quotation No.', gi.quotationNo || '-'],
      ['Job Name', gi.jobName || '-', 'PO No.', gi.poNo || '-', 'PO Date', gi.poDate || '-'],
      ['Close Size', gi.closeSize || '-', 'Item Type', gi.itemType || '-', 'Executive', gi.executive || '-'],
      ['ERP Code', gi.erpCode || '-', 'Job Card Remarks', gi.jobCardRemarks || '-', 'Sales Order Remarks', gi.salesOrderRemarks || '-'],
      ['Sales Person', gi.salesPerson || '-', '', '', '', '']
    ];
    doc.autoTable({
      startY: y,
      body: genRows.map(r => [r[0], r[1], r[2], r[3], r[4] || '', r[5] || '']),
      theme: 'grid',
      styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
      margin: { left: margin, right: margin },
      tableWidth: tableWidth,
      columnStyles: PDF_LAYOUT.col6
    });
    y = doc.lastAutoTable.finalY + sectionGap();

    // ----- Gang Jobs (above first component; same layout as packaging) -----
    const gangJobs = json.gangJobs || [];
    if (gangJobs.length > 0) {
      if (y > pageH - 100) { doc.addPage(); y = 10; }
      doc.setFontSize(10);
      doc.setFont(fontB, 'bold');
      doc.text('GANG JOBS', pageW / 2, y, { align: 'center' });
      y += 6;

      const gangQrDataByRow = gangJobs.map(g => generateQRDataURL(g.jobCardContentNo, 128));
      const gangBody = gangJobs.map((g, idx) => {
        const qrDataURL = gangQrDataByRow[idx];
        return [
          g.jobBookingNo || '-',
          g.quantity || '-',
          g.gangUps || '-',
          qrDataURL ? '' : (g.jobCardContentNo || '-')
        ];
      });

      const gangQrColIndex = 3;
      doc.autoTable({
        startY: y,
        head: [['JobBookingNo', 'Quantity', 'Gang Ups', 'JobCardContentNo (QR)']],
        body: gangBody,
        theme: 'grid',
        headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', valign: 'middle', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
        styles: { fontSize: 7, halign: 'center', valign: 'middle', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth,
        columnStyles: {
          0: { cellWidth: 55 },
          1: { cellWidth: 35 },
          2: { cellWidth: 55 },
          3: { cellWidth: tableWidth - 55 - 35 - 55 }
        },
        didParseCell: function(data) {
          if (data.section === 'body' && data.column.index === gangQrColIndex) {
            data.cell.styles.cellPadding = 1;
            data.cell.styles.minCellHeight = 18;
          }
        },
        didDrawCell: function(data) {
          if (data.section === 'body' && data.column.index === gangQrColIndex) {
            const rowIndex = data.row.index;
            const qrDataURL = gangQrDataByRow[rowIndex];
            if (!qrDataURL) return;

            const padding = 1;
            const cellW = data.cell.width;
            const cellH = data.cell.height;
            const size = Math.max(0, Math.min(cellW, cellH) - padding * 2);
            if (size <= 0) return;

            const x = data.cell.x + (cellW - size) / 2;
            const yy = data.cell.y + (cellH - size) / 2;
            doc.addImage(qrDataURL, 'PNG', x, yy, size, size);
          }
        }
      });

      y = doc.lastAutoTable.finalY + sectionGap();
    }

    // ----- 4. Per-component sections (each book component: Cover, 8 Spread, 1 Spread, etc.) -----
    const parts = json.parts || [];
    const componentBlockGap = 8;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (y > pageH - 80) { doc.addPage(); y = 10; }

      // Gap above component block so QR doesn't touch the table above
      if (i > 0) y += componentBlockGap;

      // Component heading: QR code + component name
      const qrSize = 14;
      const qrPadding = 2;
      const qrX = margin;
      const qrY = y + qrPadding;
      if (part.qrCode) {
        const qrDataURL = generateQRDataURL(part.qrCode, 128);
        if (qrDataURL) {
          doc.addImage(qrDataURL, 'PNG', qrX, qrY, qrSize, qrSize);
        } else {
          doc.setDrawColor(0, 0, 0);
          doc.rect(qrX, qrY, qrSize, qrSize);
        }
      } else {
        doc.setDrawColor(0, 0, 0);
        doc.rect(qrX, qrY, qrSize, qrSize);
      }
      doc.setFont(fontB, 'bold');
      doc.setFontSize(11);
      doc.text(part.partName || ('Component ' + (i + 1)), margin + qrSize + 4, y + qrPadding + qrSize / 2 + 2);
      y += qrSize + qrPadding * 2 + sectionGap();

      // Paper specifications table (6 columns, label cells gray)
      doc.setFont(font, 'normal');
      doc.setFontSize(8);
      const specRows = [
        ['Close Size', part.closeSize || '-', 'Colour', part.colour || '-', 'Quanitty', part.quantity || '-'],
        ['Paper Type', part.paperType || '-', 'Sheets (Full)', part.sheetsFull || '-', 'Kgs', part.kgs || '-'],
        ['Paper By', part.paperBy || '-', 'Cut Size', part.cutSize || '-', 'Sheets (Cut)', part.sheetsCut || '-'],
        ['Machine', part.machine || '-', 'Ups', part.ups || '-', '', ''],
        ['Printing Impressions', part.printingImpressions || '-', '', '', '', '']
      ];
      doc.autoTable({
        startY: y,
        body: specRows.map(r => [r[0], r[1], r[2], r[3], r[4] || '', r[5] || '']),
        theme: 'grid',
        styles: { fontSize: 7, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth,
        columnStyles: PDF_LAYOUT.col6
      });
      y = doc.lastAutoTable.finalY + sectionGap();

      // Operations table (10 columns including Employee Name)
      if (part.operations && part.operations.length > 0) {
        y = drawSectionHeading('Operations', y, true);
        const opsStartPage = doc.internal.getCurrentPageInfo().pageNumber;
        doc.autoTable({
          startY: y,
          head: [['SN', 'Operation Name', 'Schedule Machine Name', 'Schedule Qty', 'Employee Name', 'Pro.Machine Name', 'Pro. Qty', 'Date', 'Status', 'Remark']],
          body: part.operations.map(op => [
            op.sn,
            op.operationName,
            op.scheduleMachineName || '-',
            op.scheduleQty || '-',
            op.employeeName || '-',
            op.proMachineName || '-',
            op.proQty || '-',
            op.date || '-',
            op.status || '-',
            op.remark || ''
          ]),
          theme: 'grid',
          headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
          styles: { fontSize: 6, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
          margin: { left: margin, right: margin },
          tableWidth: tableWidth,
          didDrawPage: function() {
            const currentPage = doc.internal.getCurrentPageInfo().pageNumber;
            if (currentPage > opsStartPage) {
              doc.setFont(fontB, 'bold');
              doc.setFontSize(10);
              doc.text(part.partName + ' - Operations (Continued)', margin, 10);
            }
          }
        });
        y = doc.lastAutoTable.finalY + sectionGap();
      }

      // Allocated / Process Materials table
      if (part.processMaterials && part.processMaterials.length > 0) {
        y = drawSectionHeading('Process Materials', y, true);
        const procMatStartPage = doc.internal.getCurrentPageInfo().pageNumber;
        doc.autoTable({
          startY: y,
          head: [['Process Name', 'Item Name', 'Req. Qty', 'Unit']],
          body: part.processMaterials.map(m => [m.processName, m.itemName, m.reqQty, m.unit]),
          theme: 'grid',
          headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
          styles: { fontSize: 7, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
          margin: { left: margin, right: margin },
          tableWidth: tableWidth,
          didDrawPage: function() {
            const currentPage = doc.internal.getCurrentPageInfo().pageNumber;
            if (currentPage > procMatStartPage) {
              doc.setFont(fontB, 'bold');
              doc.setFontSize(10);
              doc.text(part.partName + ' - Process Materials (Continued)', margin, 10);
            }
          }
        });
        y = doc.lastAutoTable.finalY + sectionGap();
      }
    }

    // ----- 5. Paper Flow For Job Card -----
    if (y > pageH - 60) { doc.addPage(); y = 10; }
    y = drawSectionHeading('Paper Flow For Job Card', y);
    const paperFlowStartPage = doc.internal.getCurrentPageInfo().pageNumber;
    const paperFlowBody = (json.paperFlow || []).map(r => [r.jobNo, r.compName, r.stage, r.voucherNo, r.voucherDate || '-', r.itemCode, r.itemName, r.qty]);
    doc.autoTable({
      startY: y,
      head: [['Job No.', 'Comp. Name', 'Stage', 'Voucher No.', 'Voucher Date', 'Item Code', 'Item Name', 'Qty']],
      body: paperFlowBody.length ? paperFlowBody : [['-', '-', '-', '-', '-', '-', '-', '-']],
      theme: 'grid',
      headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
      styles: { fontSize: 7, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
      margin: { left: margin, right: margin },
      tableWidth: tableWidth,
      didDrawPage: function() {
        const currentPage = doc.internal.getCurrentPageInfo().pageNumber;
        if (currentPage > paperFlowStartPage) {
          doc.setFont(fontB, 'bold');
          doc.setFontSize(10);
          doc.text('Paper Flow For Job Card (Continued)', pageW / 2, 10, { align: 'center' });
        }
      }
    });
    y = doc.lastAutoTable.finalY + sectionGap();

    // ----- Delivery Details (after Paper Flow; same columns as packaging) -----
    if (y > pageH - 50) { doc.addPage(); y = 10; }
    y = drawSectionHeading('Delivery Details', y);
    const dd = json.deliveryDetails || {};
    doc.autoTable({
      startY: y,
      head: [['Order Qty', 'Gpn Qty', 'Delivered Qty', 'Delivery Date']],
      body: [[
        dd.orderQty || '-',
        dd.gpnQty || '-',
        dd.deliveredQty || '-',
        dd.deliveryDate || '-'
      ]],
      theme: 'grid',
      headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
      styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
      margin: { left: margin, right: margin },
      tableWidth: tableWidth
    });
    y = doc.lastAutoTable.finalY + sectionGap();

    // ----- Delivery Breakdown (below Delivery Details) -----
    if (y > pageH - 60) { doc.addPage(); y = 10; }
    const deliveryBreakdown = json.deliveryBreakdown || [];
    y = drawSectionHeading('Delivery Breakdown', y);
    doc.autoTable({
      startY: y,
      head: [['Voucher No', 'Dispatch Qty', 'Delivery Date']],
      body: deliveryBreakdown.length > 0
        ? deliveryBreakdown.map(r => [
            r.voucherNo || '-',
            r.dispatchQty != null ? String(r.dispatchQty) : '-',
            r.deliverydate || '-'
          ])
        : [['-', '-', '-']],
      theme: 'grid',
      headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
      styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
      margin: { left: margin, right: margin },
      tableWidth: tableWidth
    });
    y = doc.lastAutoTable.finalY + sectionGap();

    // ----- Raw Material QC Details (below Delivery Details, when data present) -----
    const rawMaterialQCDetails = json.rawMaterialQCDetails || [];
    if (rawMaterialQCDetails.length > 0) {
      if (y > pageH - 60) { doc.addPage(); y = 10; }
      y = drawSectionHeading('Raw Material QC Details', y);
      const qcStartPage = doc.internal.getCurrentPageInfo().pageNumber;
      doc.autoTable({
        startY: y,
        head: [['QA Date', 'Trans. Detail ID', 'Item Name', 'Voucher No.', 'Audit Date', 'Remarks', 'Overall Status']],
        body: rawMaterialQCDetails.map(r => [
          r.qaDate || '-',
          r.transactionDetailId != null ? String(r.transactionDetailId) : '-',
          r.itemName || '-',
          r.voucherNo || '-',
          r.auditDate || '-',
          r.remarks || '-',
          r.overallStatus || '-'
        ]),
        theme: 'grid',
        headStyles: { fillColor: PDF_LAYOUT.fillColor, halign: 'center', textColor: PDF_LAYOUT.textColor, lineColor: PDF_LAYOUT.lineColor },
        styles: { fontSize: 6, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
        margin: { left: margin, right: margin },
        tableWidth: tableWidth,
        didDrawPage: function(data) {
          const currentPage = doc.internal.getCurrentPageInfo().pageNumber;
          if (currentPage > qcStartPage) {
            doc.setFont(fontB, 'bold');
            doc.setFontSize(10);
            doc.text('Raw Material QC Details (Continued)', pageW / 2, 10, { align: 'center' });
          }
        }
      });
      y = doc.lastAutoTable.finalY + sectionGap();
    }

    // ----- 6. Footer -----
    const foot = json.footer || {};
    doc.setFont(font, 'normal');
    doc.setFontSize(8);
    doc.autoTable({
      startY: y,
      body: [
        ['PREPARED BY - ' + (foot.preparedBy || ''), 'CHECKED BY ' + (foot.checkedBy || ''), 'APPROVED ' + (foot.approved || '')],
        ['Print Date And Time: ' + (foot.printDateAndTime || '-'), '', 'ModifiedDate: ' + (foot.modifiedDate || '-')]
      ],
      theme: 'grid',
      styles: { fontSize: 8, halign: 'center', lineColor: PDF_LAYOUT.lineColor },
      margin: { left: margin, right: margin },
      tableWidth: tableWidth,
      columnStyles: {
        0: { cellWidth: PDF_LAYOUT.footerColWidth, fillColor: PDF_LAYOUT.fillColor },
        1: { cellWidth: PDF_LAYOUT.footerColWidth, fillColor: PDF_LAYOUT.fillColor },
        2: { cellWidth: PDF_LAYOUT.footerColWidth, fillColor: PDF_LAYOUT.fillColor }
      },
      didParseCell: function(data) {
        if (data.section === 'body' && data.row.index === 1 && data.column.index === 1) {
          data.cell.styles.fillColor = [255, 255, 255];
        }
      }
    });

    return doc;
  }

  function downloadPdf() {
    if (!currentJobJson || !currentJobType) return;
    const doc = currentJobType === 'packaging'
      ? buildPackagingPdf(currentJobJson)
      : buildCommercialPdf(currentJobJson);
    const filename = 'JobCard_' + (currentJobJson.displayId || currentJobNumber).replace(/\s/g, '_') + '.pdf';
    doc.save(filename);
  }

  function toggleJsonPreview() {
    if (!currentJobJson) return;
    if (jsonPreview.classList.contains('hidden')) {
      jsonContent.textContent = JSON.stringify(currentJobJson, null, 2);
      jsonPreview.classList.remove('hidden');
      viewJsonBtn.textContent = 'Hide JSON';
    } else {
      jsonPreview.classList.add('hidden');
      viewJsonBtn.textContent = 'View JSON';
    }
  }

  const BASE_SEARCH_COLUMNS_BEFORE = [
    { key: 'jobBookingNo', label: 'Job Booking No', width: 7, filter: 'text', freeze: true },
    { key: 'clientName', label: 'Client Name', width: 8, filter: 'text', freeze: true },
    { key: 'salesPersonName', label: 'Sales Person', width: 6, filter: 'text', freeze: true },
    { key: 'jobName', label: 'Job Name', width: 9, filter: 'text', freeze: true },
    { key: 'orderQuantity', label: 'Order Qty', width: 4.5, sum: true, filter: 'minmax', freeze: true },
    // Book details of the main text component (blank for jobs without pages, e.g. cartons)
    { key: 'noOfPages', label: 'Pages', width: 4, filter: 'minmax' },
    { key: 'bookSize', label: 'Book Size', width: 5, filter: 'text' },
    { key: 'noOfForms', label: 'Forms', width: 4, filter: 'minmax' },
    { key: 'gpnQty', label: 'GpnQty', width: 4.5, sum: true, filter: 'minmax' },
    { key: 'deliveredQty', label: 'DeliveredQty', width: 5, sum: true, filter: 'minmax' },
    { key: 'bindingProdQty', label: 'BindingProdQty', width: 5.5, sum: true, filter: 'minmax' },
    // GPN Qty as % of BindingProdQty (blank when nothing produced)
    { key: 'gpnPct', label: 'GPN %', width: 4, filter: 'minmax' },
    { key: 'printCompletionPct', label: 'PrintCompletion%', width: 5.5, filter: 'minmax' }
  ];
  const BASE_SEARCH_COLUMNS_AFTER = [
    { key: 'printStatus', label: 'PrintStatus', width: 5, filter: 'text' },
    { key: 'printEnd', label: 'PrintEnd', width: 5 },
    { key: 'deliveryDate', label: 'Delivery Date', width: 5 },
    { key: 'productCode', label: 'Product Code', width: 5, filter: 'text' },
    { key: 'refProductMasterCode', label: 'Ref Product Code', width: 5.5, filter: 'text' },
    { key: 'poNo', label: 'PO No', width: 4.5, filter: 'text' },
    { key: 'poDate', label: 'PO Date', width: 4.5 },
    { key: 'jobBookingDate', label: 'Job Date', width: 4.5 },
    { key: 'status', label: 'Status', width: 4.5, filter: 'text' },
    { key: 'statusReason', label: 'Status reason', width: 6.5, filter: 'text' }
  ];

  let printComponentNames = [];
  let printComponentsExpanded = false; // collapsed by default: single "Component wise Comp %" column
  let SEARCH_COLUMNS = BASE_SEARCH_COLUMNS_BEFORE.concat(BASE_SEARCH_COLUMNS_AFTER);
  let builtSearchTableId = '';
  let freezeLeftOffsets = [];

  // ---- Excel-style table formatting (font size, wrap, column width, row height) ----
  // Saved in this browser so the layout stays the same on the next visit.
  const TABLE_FORMAT_STORAGE_KEY = 'jobCardGenerator.tableFormat.v1';
  const FONT_MIN = 8, FONT_MAX = 24;
  const COL_MIN = 30, COL_MAX = 1000, COL_STEP = 10;
  const ROW_MIN = 16, ROW_MAX = 200, ROW_STEP = 2;
  const ALL_COLUMNS = '__all__';
  let tableFormat = loadTableFormat();
  let formatTargetKey = ALL_COLUMNS;

  function defaultTableFormat() {
    // fontSize / rowHeight null = default; colWidths px by column key; wrapCols overrides per key
    return { fontSize: null, rowHeight: null, colWidths: {}, wrapCols: {} };
  }

  function loadTableFormat() {
    try {
      const raw = localStorage.getItem(TABLE_FORMAT_STORAGE_KEY);
      if (!raw) return defaultTableFormat();
      const saved = JSON.parse(raw) || {};
      const fmt = defaultTableFormat();
      if (Number.isFinite(saved.fontSize)) fmt.fontSize = saved.fontSize;
      if (Number.isFinite(saved.rowHeight)) fmt.rowHeight = saved.rowHeight;
      if (saved.colWidths && typeof saved.colWidths === 'object') fmt.colWidths = saved.colWidths;
      if (saved.wrapCols && typeof saved.wrapCols === 'object') fmt.wrapCols = saved.wrapCols;
      return fmt;
    } catch (e) {
      return defaultTableFormat();
    }
  }

  function saveTableFormat() {
    try {
      localStorage.setItem(TABLE_FORMAT_STORAGE_KEY, JSON.stringify(tableFormat));
    } catch (e) { /* storage full or blocked: formatting still works for this visit */ }
  }

  function clampNum(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  function hasCustomColWidths() {
    return Object.keys(tableFormat.colWidths || {}).length > 0;
  }

  function getDefaultColPx(col) {
    if (col.minWidthPx) return col.minWidthPx;
    // Default widths are % of the 1400px minimum table width
    return Math.round((col.width || 6) * 14);
  }

  function getColPx(col) {
    const w = tableFormat.colWidths[col.key];
    return Number.isFinite(w) ? w : getDefaultColPx(col);
  }

  function isColWrapped(col) {
    const override = tableFormat.wrapCols[col.key];
    return typeof override === 'boolean' ? override : !!col.wrap;
  }

  function getDefaultFontPx() {
    const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return Math.round(rootPx * 0.8);
  }

  function getCurrentFontPx() {
    return tableFormat.fontSize || getDefaultFontPx();
  }

  /** First time a width is changed, freeze every column at its current on-screen width */
  function snapshotColumnWidths() {
    if (hasCustomColWidths() || !resultsThead) return;
    const labelCells = resultsThead.querySelectorAll('tr.results-thead-labels th');
    SEARCH_COLUMNS.forEach((col, idx) => {
      const cell = labelCells[idx];
      const w = cell ? Math.round(cell.getBoundingClientRect().width) : 0;
      tableFormat.colWidths[col.key] = w > 0 ? w : getDefaultColPx(col);
    });
  }

  function setColWidth(key, px) {
    snapshotColumnWidths();
    tableFormat.colWidths[key] = Math.round(clampNum(px, COL_MIN, COL_MAX));
  }

  function applyColumnWidths() {
    if (!resultsTable) return;
    const custom = hasCustomColWidths();
    if (resultsColgroup) {
      const cols = resultsColgroup.querySelectorAll('col');
      SEARCH_COLUMNS.forEach((col, idx) => {
        const colEl = cols[idx];
        if (!colEl) return;
        if (custom) {
          colEl.style.minWidth = '';
          colEl.style.width = getColPx(col) + 'px';
        } else if (col.minWidthPx) {
          colEl.style.minWidth = col.minWidthPx + 'px';
          colEl.style.width = col.minWidthPx + 'px';
        } else {
          colEl.style.minWidth = '';
          colEl.style.width = (col.width || 100 / SEARCH_COLUMNS.length) + '%';
        }
      });
    }
    if (resultsThead) {
      resultsThead.querySelectorAll('tr.results-thead-labels th').forEach((th, idx) => {
        const col = SEARCH_COLUMNS[idx];
        th.style.minWidth = !custom && col && col.minWidthPx ? col.minWidthPx + 'px' : '';
      });
    }
    updateTableScrollMode();
  }

  function applyWrapClasses() {
    if (!resultsTbody) return;
    const wrapped = SEARCH_COLUMNS.map(isColWrapped);
    resultsTbody.querySelectorAll('tr.result-row').forEach(tr => {
      Array.prototype.forEach.call(tr.children, (td, idx) => {
        td.classList.toggle('col-wrap', !!wrapped[idx]);
      });
    });
  }

  function applyTableFormatStyles() {
    if (!resultsTable) return;
    if (tableFormat.fontSize) {
      resultsTable.style.setProperty('--results-font-size', tableFormat.fontSize + 'px');
    } else {
      resultsTable.style.removeProperty('--results-font-size');
    }
    if (tableFormat.rowHeight) {
      resultsTable.classList.add('fixed-row-height');
      resultsTable.style.setProperty('--results-row-h', tableFormat.rowHeight + 'px');
    } else {
      resultsTable.classList.remove('fixed-row-height');
      resultsTable.style.removeProperty('--results-row-h');
    }
  }

  function refreshAfterFormatChange() {
    saveTableFormat();
    updateFormatToolbar();
    requestAnimationFrame(syncFreezePane);
  }

  // Measure text with the table's own font (used by Auto-fit)
  let measureCanvasCtx = null;
  function measureTextPx(text, font) {
    if (!measureCanvasCtx) measureCanvasCtx = document.createElement('canvas').getContext('2d');
    measureCanvasCtx.font = font;
    return measureCanvasCtx.measureText(text).width;
  }

  function autoFitColumnPx(colIndex) {
    const col = SEARCH_COLUMNS[colIndex];
    if (!col || !resultsTable) return null;
    const sampleTd = resultsTbody ? resultsTbody.querySelector('tr.result-row td') : null;
    const bodyStyle = getComputedStyle(sampleTd || resultsTable);
    const bodyFont = bodyStyle.font || (bodyStyle.fontSize + ' ' + bodyStyle.fontFamily);
    let maxW = 0;
    resultsTbody.querySelectorAll('tr.result-row').forEach(tr => {
      const td = tr.children[colIndex];
      if (!td) return;
      const text = td.textContent || '';
      if (text) maxW = Math.max(maxW, measureTextPx(text, bodyFont));
    });
    const footCell = resultsTfoot ? resultsTfoot.querySelector('tr td:nth-child(' + (colIndex + 1) + ')') : null;
    if (footCell && footCell.textContent) {
      const fs = getComputedStyle(footCell);
      maxW = Math.max(maxW, measureTextPx(footCell.textContent, fs.font || bodyFont));
    }
    // Headings wrap, so they only need room for their longest word
    const th = resultsThead ? resultsThead.querySelectorAll('tr.results-thead-labels th')[colIndex] : null;
    if (th) {
      const hs = getComputedStyle(th);
      const headFont = hs.font || bodyFont;
      String(col.label || '').split(/\s+/).forEach(word => {
        maxW = Math.max(maxW, measureTextPx(word, headFont));
      });
      if (col.showExpandToggle) maxW += 22;
    }
    const pad = sampleTd
      ? (parseFloat(bodyStyle.paddingLeft) || 0) + (parseFloat(bodyStyle.paddingRight) || 0)
      : 12;
    const minForFilter = col.filter === 'minmax' || col.filter === 'text' ? 44 : COL_MIN;
    return Math.ceil(Math.max(minForFilter, maxW + pad + 6));
  }

  function autoFitColumns(keys) {
    snapshotColumnWidths();
    SEARCH_COLUMNS.forEach((col, idx) => {
      if (keys && keys.indexOf(col.key) === -1) return;
      const px = autoFitColumnPx(idx);
      if (px) tableFormat.colWidths[col.key] = Math.round(clampNum(px, COL_MIN, COL_MAX));
    });
    applyColumnWidths();
    refreshAfterFormatChange();
  }

  function targetColumns() {
    if (formatTargetKey === ALL_COLUMNS) return SEARCH_COLUMNS.slice();
    const col = SEARCH_COLUMNS.find(c => c.key === formatTargetKey);
    return col ? [col] : [];
  }

  function setFormatTarget(key) {
    const exists = key === ALL_COLUMNS || SEARCH_COLUMNS.some(c => c.key === key);
    formatTargetKey = exists ? key : ALL_COLUMNS;
    const sel = $('fmtColSelect');
    if (sel) sel.value = formatTargetKey;
    if (resultsThead) {
      resultsThead.querySelectorAll('tr.results-thead-labels th').forEach((th, idx) => {
        const col = SEARCH_COLUMNS[idx];
        th.classList.toggle('col-selected', !!col && col.key === formatTargetKey);
      });
    }
    updateFormatToolbar();
  }

  function refreshFormatColumnSelect() {
    const sel = $('fmtColSelect');
    if (!sel) return;
    sel.innerHTML = '';
    const allOpt = document.createElement('option');
    allOpt.value = ALL_COLUMNS;
    allOpt.textContent = 'All columns';
    sel.appendChild(allOpt);
    SEARCH_COLUMNS.forEach(col => {
      const opt = document.createElement('option');
      opt.value = col.key;
      opt.textContent = col.label;
      sel.appendChild(opt);
    });
    setFormatTarget(formatTargetKey);
  }

  function updateFormatToolbar() {
    const fontVal = $('fmtFontVal');
    if (fontVal) fontVal.textContent = String(getCurrentFontPx());
    const fontDec = $('fmtFontDec');
    const fontInc = $('fmtFontInc');
    if (fontDec) fontDec.disabled = getCurrentFontPx() <= FONT_MIN;
    if (fontInc) fontInc.disabled = getCurrentFontPx() >= FONT_MAX;

    const cols = targetColumns();
    const wrapBtn = $('fmtWrap');
    if (wrapBtn) {
      const allWrapped = cols.length > 0 && cols.every(isColWrapped);
      wrapBtn.setAttribute('aria-pressed', allWrapped ? 'true' : 'false');
      wrapBtn.title = formatTargetKey === ALL_COLUMNS
        ? 'Wrap text in all columns'
        : 'Wrap text in the selected column';
    }

    const widthInput = $('fmtColWidth');
    if (widthInput && document.activeElement !== widthInput) {
      if (cols.length === 1) {
        widthInput.value = String(getColPx(cols[0]));
        widthInput.placeholder = '';
      } else {
        const widths = cols.map(getColPx);
        const same = widths.length > 0 && widths.every(w => w === widths[0]);
        widthInput.value = same && hasCustomColWidths() ? String(widths[0]) : '';
        widthInput.placeholder = 'Mixed';
      }
    }

    const rowInput = $('fmtRowHeight');
    if (rowInput && document.activeElement !== rowInput) {
      rowInput.value = tableFormat.rowHeight ? String(tableFormat.rowHeight) : '';
    }
  }

  function changeFontSize(delta) {
    const next = clampNum(getCurrentFontPx() + delta, FONT_MIN, FONT_MAX);
    tableFormat.fontSize = next === getDefaultFontPx() ? null : next;
    applyTableFormatStyles();
    refreshAfterFormatChange();
  }

  function toggleWrapForTarget() {
    const cols = targetColumns();
    if (!cols.length) return;
    const turnOn = !cols.every(isColWrapped);
    cols.forEach(col => {
      // Store only differences from the column's built-in default
      if (turnOn === !!col.wrap) delete tableFormat.wrapCols[col.key];
      else tableFormat.wrapCols[col.key] = turnOn;
    });
    applyWrapClasses();
    refreshAfterFormatChange();
  }

  function setTargetColumnWidth(px) {
    const cols = targetColumns();
    if (!cols.length || !Number.isFinite(px)) return;
    snapshotColumnWidths();
    cols.forEach(col => setColWidth(col.key, px));
    applyColumnWidths();
    refreshAfterFormatChange();
  }

  function stepTargetColumnWidth(delta) {
    const cols = targetColumns();
    if (!cols.length) return;
    snapshotColumnWidths();
    cols.forEach(col => setColWidth(col.key, getColPx(col) + delta));
    applyColumnWidths();
    refreshAfterFormatChange();
  }

  function measureCurrentRowHeight() {
    const tr = resultsTbody ? resultsTbody.querySelector('tr.result-row') : null;
    return tr ? Math.round(tr.getBoundingClientRect().height) : 28;
  }

  function setRowHeight(px) {
    tableFormat.rowHeight = px == null ? null : Math.round(clampNum(px, ROW_MIN, ROW_MAX));
    applyTableFormatStyles();
    refreshAfterFormatChange();
  }

  function stepRowHeight(delta) {
    const current = tableFormat.rowHeight || measureCurrentRowHeight();
    setRowHeight(current + delta);
  }

  function resetTableFormat() {
    tableFormat = defaultTableFormat();
    applyTableFormatStyles();
    applyColumnWidths();
    applyWrapClasses();
    refreshAfterFormatChange();
  }

  /** Drag a heading's right edge to resize; double-click it to auto-fit (like Excel) */
  function attachColumnResizeHandle(th, colIndex) {
    const handle = document.createElement('span');
    handle.className = 'col-resize-handle';
    handle.title = 'Drag to resize · double-click to auto-fit';
    handle.addEventListener('click', e => e.stopPropagation());
    handle.addEventListener('dblclick', e => {
      e.preventDefault();
      e.stopPropagation();
      const col = SEARCH_COLUMNS[colIndex];
      if (col) autoFitColumns([col.key]);
    });
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const col = SEARCH_COLUMNS[colIndex];
      if (!col) return;
      e.preventDefault();
      e.stopPropagation();
      snapshotColumnWidths();
      const startX = e.clientX;
      const startW = getColPx(col);
      let rafId = 0;
      handle.classList.add('active');
      document.body.classList.add('col-resizing');
      try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      const onMove = ev => {
        setColWidth(col.key, startW + (ev.clientX - startX));
        if (!rafId) {
          rafId = requestAnimationFrame(() => {
            rafId = 0;
            applyColumnWidths();
            syncFreezePane();
            if (formatTargetKey === col.key || formatTargetKey === ALL_COLUMNS) updateFormatToolbar();
          });
        }
      };
      const onUp = () => {
        handle.classList.remove('active');
        document.body.classList.remove('col-resizing');
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onUp);
        applyColumnWidths();
        refreshAfterFormatChange();
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onUp);
    });
    th.appendChild(handle);
  }

  function setupFormatToolbar() {
    const on = (id, evt, fn) => { const el = $(id); if (el) el.addEventListener(evt, fn); };
    on('fmtFontDec', 'click', () => changeFontSize(-1));
    on('fmtFontInc', 'click', () => changeFontSize(1));
    on('fmtWrap', 'click', toggleWrapForTarget);
    on('fmtColSelect', 'change', e => setFormatTarget(e.target.value));
    on('fmtColDec', 'click', () => stepTargetColumnWidth(-COL_STEP));
    on('fmtColInc', 'click', () => stepTargetColumnWidth(COL_STEP));
    on('fmtColAutofit', 'click', () => {
      autoFitColumns(formatTargetKey === ALL_COLUMNS ? null : [formatTargetKey]);
    });
    on('fmtColWidth', 'change', e => {
      const px = parseFloat(e.target.value);
      if (Number.isFinite(px)) setTargetColumnWidth(px);
      else updateFormatToolbar();
    });
    on('fmtColWidth', 'keydown', e => { if (e.key === 'Enter') e.target.blur(); });
    on('fmtRowDec', 'click', () => stepRowHeight(-ROW_STEP));
    on('fmtRowInc', 'click', () => stepRowHeight(ROW_STEP));
    on('fmtRowHeight', 'change', e => {
      const v = String(e.target.value).trim();
      const px = parseFloat(v);
      setRowHeight(v === '' || !Number.isFinite(px) ? null : px);
    });
    on('fmtRowHeight', 'keydown', e => { if (e.key === 'Enter') e.target.blur(); });
    on('fmtReset', 'click', resetTableFormat);
    // Phones: toolbar is folded behind a "Format" button to save space
    on('fmtToggleBtn', 'click', e => {
      const open = resultsSection.classList.toggle('format-open');
      e.currentTarget.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    applyTableFormatStyles();
    updateFormatToolbar();
  }

  function isPrintComponentKey(key) {
    return typeof key === 'string' && key.indexOf('printComp:') === 0;
  }

  function printComponentNameFromKey(key) {
    return isPrintComponentKey(key) ? key.slice('printComp:'.length) : '';
  }

  /** Parse "4 Col Pgs 97%, Book Cover 98%" → { "4 Col Pgs": 97, "Book Cover": 98 } */
  function parsePrintByComponent(str) {
    const map = {};
    if (str == null || String(str).trim() === '') return map;
    String(str).split(',').forEach(part => {
      const s = part.trim();
      if (!s) return;
      const m = s.match(/^(.+?)\s+(\d+(?:\.\d+)?%|-)$/);
      if (!m) return;
      const name = m[1].trim();
      if (!name) return;
      map[name] = m[2] === '-' ? null : parseFloat(m[2]);
    });
    return map;
  }

  function rebuildSearchColumns() {
    let middle = [];
    if (printComponentNames.length > 0) {
      if (printComponentsExpanded) {
        middle = printComponentNames.map((name, i) => ({
          key: 'printComp:' + name,
          label: name,
          width: 6,
          minWidthPx: 130,
          filter: 'minmax',
          isPrintComponent: true,
          showExpandToggle: i === 0
        }));
      } else {
        middle = [{
          key: 'printByComponentCollapsed',
          label: 'Component wise Comp %',
          width: 8,
          filter: 'text',
          wrap: true,
          isPrintComponentGroup: true,
          showExpandToggle: true
        }];
      }
    }
    SEARCH_COLUMNS = BASE_SEARCH_COLUMNS_BEFORE.concat(middle, BASE_SEARCH_COLUMNS_AFTER);
  }

  function getSearchTableBuildId() {
    return 'v9-comp:' + (printComponentsExpanded ? 'exp' : 'col') + ':' + printComponentNames.join('|');
  }

  function updateTableScrollMode() {
    if (!resultsTable) return;
    if (printComponentsExpanded && printComponentNames.length > 0) {
      resultsTable.classList.add('components-expanded');
      // Wide enough that each column can show full values; horizontal scroll after Order Qty
      const minW = Math.max(1600, 700 + SEARCH_COLUMNS.length * 120);
      resultsTable.style.minWidth = minW + 'px';
    } else {
      resultsTable.classList.remove('components-expanded');
      resultsTable.style.minWidth = '1400px';
    }
    if (hasCustomColWidths()) {
      // Columns sized by the user: table is exactly as wide as its columns
      const total = SEARCH_COLUMNS.reduce((sum, col) => sum + getColPx(col), 0);
      resultsTable.classList.add('custom-widths');
      resultsTable.style.width = total + 'px';
      resultsTable.style.minWidth = total + 'px';
    } else {
      resultsTable.classList.remove('custom-widths');
      resultsTable.style.width = '';
    }
  }

  function togglePrintComponentsExpanded(e) {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!printComponentNames.length) return;
    printComponentsExpanded = !printComponentsExpanded;
    rebuildSearchColumns();
    builtSearchTableId = '';
    searchTableFrameReady = false;
    ensureSearchTableFrame();
    renderSearchResultsBody(applyHeaderFilters(searchResults));
    updateTableScrollMode();
    requestAnimationFrame(syncFreezePane);
  }

  function enrichSearchResults(rows) {
    const order = [];
    const seen = new Set();
    const enriched = (rows || []).map(row => {
      const map = parsePrintByComponent(row.printByComponent);
      Object.keys(map).forEach(name => {
        if (!seen.has(name)) {
          seen.add(name);
          order.push(name);
        }
      });
      return Object.assign({}, row, { printComponents: map });
    });
    printComponentNames = order;
    // Keep collapsed by default on each new search
    printComponentsExpanded = false;
    rebuildSearchColumns();
    builtSearchTableId = '';
    searchTableFrameReady = false;
    Object.keys(headerMinMaxFilters || {}).forEach(key => {
      if (isPrintComponentKey(key) && !printComponentNames.includes(printComponentNameFromKey(key))) {
        delete headerMinMaxFilters[key];
      }
    });
    if (headerTextFilters) delete headerTextFilters.printByComponentCollapsed;
    return enriched;
  }

  function getSearchRowValue(row, key) {
    if (!row) return '';
    if (key === 'printByComponentCollapsed') {
      return row.printByComponent != null ? row.printByComponent : '';
    }
    if (isPrintComponentKey(key)) {
      const map = row.printComponents || {};
      const val = map[printComponentNameFromKey(key)];
      return val == null ? '' : val;
    }
    if (key === 'status') return row.status != null && row.status !== '' ? row.status : (row.jobStatus != null ? row.jobStatus : '');
    if (key === 'statusReason') {
      return row.statusReason != null && row.statusReason !== ''
        ? row.statusReason
        : (row.jcSearchStatusReason != null ? row.jcSearchStatusReason : '');
    }
    return row[key];
  }

  let searchTableFrameReady = false;
  let headerTextFilters = {};
  let headerMinMaxFilters = {};
  let headerFilterTimer = null;

  function formatCellVal(val) {
    if (val == null) return '';
    if (val instanceof Date) {
      const d = val.getDate(), m = val.getMonth() + 1, y = val.getFullYear();
      return String(d).padStart(2, '0') + '-' + String(m).padStart(2, '0') + '-' + y;
    }
    const s = String(val);
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (iso) return iso[3] + '-' + iso[2] + '-' + iso[1];
    return s;
  }

  function formatSearchCell(row, key) {
    const raw = getSearchRowValue(row, key);
    if (key === 'printCompletionPct' || key === 'gpnPct' || isPrintComponentKey(key)) {
      if (raw == null || raw === '') return '';
      const s = String(raw).trim();
      if (!s) return '';
      return s.endsWith('%') ? s : s + '%';
    }
    return formatCellVal(raw);
  }

  function normalizeFilterStr(val) {
    return String(val == null ? '' : val).trim().toLowerCase();
  }

  function parseFilterNumber(val) {
    if (val == null || String(val).trim() === '') return null;
    const num = parseFloat(String(val).replace(/,/g, '').trim());
    return Number.isFinite(num) ? num : null;
  }

  function scheduleHeaderFilterRefresh() {
    if (headerFilterTimer) clearTimeout(headerFilterTimer);
    headerFilterTimer = setTimeout(() => {
      selectedSearchRow = null;
      resultsActions.classList.add('hidden');
      selectedJobInfo.textContent = '';
      renderSearchResultsBody(applyHeaderFilters(searchResults));
    }, 120);
  }

  function applyHeaderFilters(rows) {
    const activeText = Object.entries(headerTextFilters || {}).filter(([, v]) => normalizeFilterStr(v) !== '');
    const activeMinMax = Object.entries(headerMinMaxFilters || {}).filter(([, range]) => {
      if (!range) return false;
      return String(range.min || '').trim() !== '' || String(range.max || '').trim() !== '';
    });
    if (activeText.length === 0 && activeMinMax.length === 0) return rows;
    return (rows || []).filter(row => {
      const textOk = activeText.every(([key, expected]) => {
        const actual = normalizeFilterStr(formatCellVal(getSearchRowValue(row, key)));
        return actual.includes(normalizeFilterStr(expected));
      });
      if (!textOk) return false;
      return activeMinMax.every(([key, range]) => {
        const num = parseFilterNumber(getSearchRowValue(row, key));
        if (num == null) return false;
        const min = parseFilterNumber(range.min);
        const max = parseFilterNumber(range.max);
        if (min != null && num < min) return false;
        if (max != null && num > max) return false;
        return true;
      });
    });
  }

  // Keep old name as alias for any leftover callers
  function applyHeaderTextFilters(rows) {
    return applyHeaderFilters(rows);
  }

  function syncStickyHeaderOffset() {
    if (!resultsTable || !resultsThead) return;
    const labelRow = resultsThead.querySelector('tr.results-thead-labels');
    if (!labelRow) return;
    const h = Math.ceil(labelRow.getBoundingClientRect().height);
    resultsTable.style.setProperty('--results-thead-labels-h', h + 'px');
  }

  function syncFreezePane() {
    if (!resultsThead) return;
    const labelCells = resultsThead.querySelectorAll('tr.results-thead-labels th');
    freezeLeftOffsets = SEARCH_COLUMNS.map(() => 0);
    let left = 0;
    SEARCH_COLUMNS.forEach((col, idx) => {
      freezeLeftOffsets[idx] = left;
      if (col.freeze && labelCells[idx]) {
        left += labelCells[idx].getBoundingClientRect().width;
      }
    });
    document.querySelectorAll('.results-table .col-frozen').forEach(cell => {
      const idx = Number(cell.dataset.colIndex);
      if (!Number.isNaN(idx) && freezeLeftOffsets[idx] != null) {
        cell.style.left = freezeLeftOffsets[idx] + 'px';
      }
    });
    syncStickyHeaderOffset();
  }

  function applyFreezeToCell(cell, colIndex) {
    const col = SEARCH_COLUMNS[colIndex];
    if (!col || !col.freeze) return;
    cell.classList.add('col-frozen');
    cell.dataset.colIndex = String(colIndex);
    if (colIndex === SEARCH_COLUMNS.length - 1 || !SEARCH_COLUMNS[colIndex + 1]?.freeze) {
      cell.classList.add('col-frozen-last');
    }
    if (freezeLeftOffsets[colIndex] != null) {
      cell.style.left = freezeLeftOffsets[colIndex] + 'px';
    }
  }

  function ensureSearchTableFrame() {
    const buildId = getSearchTableBuildId();
    if (builtSearchTableId === buildId && searchTableFrameReady) return;
    builtSearchTableId = buildId;
    searchTableFrameReady = false;
    if (resultsColgroup) {
      resultsColgroup.innerHTML = '';
      SEARCH_COLUMNS.forEach(() => {
        resultsColgroup.appendChild(document.createElement('col'));
      });
    }

    resultsThead.innerHTML = '';

    // Header labels
    const theadTr = document.createElement('tr');
    theadTr.className = 'results-thead-labels';
    SEARCH_COLUMNS.forEach((col, idx) => {
      const th = document.createElement('th');
      if (col.showExpandToggle) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'col-expand-toggle';
        btn.textContent = printComponentsExpanded ? '−' : '+';
        btn.title = printComponentsExpanded
          ? 'Collapse component columns'
          : 'Expand component columns';
        btn.setAttribute('aria-expanded', printComponentsExpanded ? 'true' : 'false');
        btn.addEventListener('click', togglePrintComponentsExpanded);
        th.appendChild(btn);
        th.appendChild(document.createTextNode(' '));
      }
      th.appendChild(document.createTextNode(col.label));
      if (col.isPrintComponent) th.classList.add('col-print-comp');
      if (col.isPrintComponentGroup) th.classList.add('col-print-comp-group');
      // Click a heading to pick that column in the formatting toolbar
      th.title = col.label + ' — click to select column for formatting';
      th.addEventListener('click', () => {
        setFormatTarget(formatTargetKey === col.key ? ALL_COLUMNS : col.key);
      });
      attachColumnResizeHandle(th, idx);
      applyFreezeToCell(th, idx);
      theadTr.appendChild(th);
    });
    resultsThead.appendChild(theadTr);

    // Filter row (text + min/max qty columns)
    const anyFilters = SEARCH_COLUMNS.some(c => c.filter === 'text' || c.filter === 'minmax');
    if (anyFilters) {
      const filterTr = document.createElement('tr');
      filterTr.className = 'results-thead-filters';
      SEARCH_COLUMNS.forEach((col, idx) => {
        const th = document.createElement('th');
        applyFreezeToCell(th, idx);
        if (col.isPrintComponent) th.classList.add('col-print-comp');
        if (col.isPrintComponentGroup) th.classList.add('col-print-comp-group');
        if (col.filter === 'text') {
          const input = document.createElement('input');
          input.type = 'text';
          input.className = 'header-filter-input';
          input.placeholder = 'Filter...';
          input.autocomplete = 'off';
          input.dataset.key = col.key;
          input.value = headerTextFilters[col.key] || '';
          input.addEventListener('input', () => {
            headerTextFilters[col.key] = input.value || '';
            scheduleHeaderFilterRefresh();
          });
          th.appendChild(makeClearable(input, { label: col.label + ' filter', className: 'is-header' }));
        } else if (col.filter === 'minmax') {
          const wrap = document.createElement('div');
          wrap.className = 'header-minmax-filter';
          const saved = headerMinMaxFilters[col.key] || { min: '', max: '' };
          const minInput = document.createElement('input');
          minInput.type = 'number';
          minInput.className = 'header-filter-input header-minmax-input';
          minInput.placeholder = 'Min';
          minInput.autocomplete = 'off';
          minInput.dataset.key = col.key;
          minInput.dataset.bound = 'min';
          minInput.value = saved.min || '';
          const maxInput = document.createElement('input');
          maxInput.type = 'number';
          maxInput.className = 'header-filter-input header-minmax-input';
          maxInput.placeholder = 'Max';
          maxInput.autocomplete = 'off';
          maxInput.dataset.key = col.key;
          maxInput.dataset.bound = 'max';
          maxInput.value = saved.max || '';
          const onMinMaxInput = () => {
            headerMinMaxFilters[col.key] = {
              min: minInput.value || '',
              max: maxInput.value || ''
            };
            scheduleHeaderFilterRefresh();
          };
          minInput.addEventListener('input', onMinMaxInput);
          maxInput.addEventListener('input', onMinMaxInput);
          wrap.appendChild(makeClearable(minInput, { label: col.label + ' min', className: 'is-header' }));
          wrap.appendChild(makeClearable(maxInput, { label: col.label + ' max', className: 'is-header' }));
          th.appendChild(wrap);
        }
        filterTr.appendChild(th);
      });
      resultsThead.appendChild(filterTr);
    }

    searchTableFrameReady = true;
    applyColumnWidths(); // also runs updateTableScrollMode
    applyTableFormatStyles();
    refreshFormatColumnSelect();
    requestAnimationFrame(syncFreezePane);
  }

  function renderTotalsRow(results) {
    if (!resultsTfoot) return;
    resultsTfoot.innerHTML = '';
    const sumCols = SEARCH_COLUMNS.filter(c => c.sum);
    if (sumCols.length === 0 || !results || results.length === 0) return;

    const sums = {};
    sumCols.forEach(col => { sums[col.key] = 0; });
    results.forEach(row => {
      sumCols.forEach(col => {
        const raw = getSearchRowValue(row, col.key);
        const num = parseFloat(raw);
        if (!Number.isNaN(num)) sums[col.key] += num;
      });
    });

    const tr = document.createElement('tr');
    tr.className = 'results-tfoot-totals';
    // One cell per column (no colspan) so horizontal freeze stays aligned through Order Qty
    SEARCH_COLUMNS.forEach((col, idx) => {
      const cell = document.createElement('td');
      if (col.sum) {
        const total = sums[col.key];
        cell.textContent = Number.isInteger(total) ? String(total) : total.toFixed(2);
      } else if (idx === 0) {
        cell.textContent = 'Total';
        cell.classList.add('totals-label');
      } else {
        cell.textContent = '';
      }
      applyFreezeToCell(cell, idx);
      tr.appendChild(cell);
    });
    resultsTfoot.appendChild(tr);
  }

  function renderSearchResultsBody(results) {
    resultsTbody.innerHTML = '';
    if (!results || results.length === 0) {
      resultsTbody.innerHTML = '<tr><td colspan="' + SEARCH_COLUMNS.length + '">No rows found.</td></tr>';
      if (resultsTfoot) resultsTfoot.innerHTML = '';
      return;
    }
    results.forEach((row, index) => {
      const tr = document.createElement('tr');
      tr.dataset.index = index;
      tr.classList.add('result-row');
      SEARCH_COLUMNS.forEach((col, idx) => {
        const td = document.createElement('td');
        td.textContent = formatSearchCell(row, col.key);
        if (isColWrapped(col)) td.classList.add('col-wrap');
        if (col.isPrintComponent) td.classList.add('col-print-comp');
        if (col.isPrintComponentGroup) td.classList.add('col-print-comp-group');
        applyFreezeToCell(td, idx);
        tr.appendChild(td);
      });
      tr.addEventListener('click', function () {
        document.querySelectorAll('.results-table tbody tr.result-row').forEach(r => r.classList.remove('selected'));
        tr.classList.add('selected');
        selectedSearchRow = row;
        resultsActions.classList.remove('hidden');
        selectedJobInfo.textContent = row.jobBookingNo + (row.clientName ? (' · ' + row.clientName) : '');
      });
      resultsTbody.appendChild(tr);
    });
    renderTotalsRow(results);
    requestAnimationFrame(syncFreezePane);
  }

  async function loadBookSizeOptions(database) {
    try {
      const res = await fetch(`${CONFIG.apiBaseUrl}/job-card/filters/book-sizes?database=${encodeURIComponent(database)}`);
      const data = res.ok ? await res.json() : [];
      bookSizeList = (Array.isArray(data) ? data : []).map(s => String(s.bookSize || '').trim()).filter(Boolean);
    } catch (e) {
      bookSizeList = [];
      console.warn('Book size options load failed:', e.message);
    }
  }

  /** "210x148", "210 X 148", "210*148" → "210 x 148" (the format the API returns). */
  function normalizeBookSize(text) {
    return String(text || '').trim().replace(/\s*[x×*]\s*/i, ' x ');
  }

  /** Whole number >= 0 typed in a filter box, or '' when blank / invalid. */
  function readCountInput(input) {
    const s = input && input.value != null ? String(input.value).trim() : '';
    if (!s) return '';
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 ? String(Math.floor(n)) : '';
  }

  /** Percentage > 0 typed in a filter box (decimals allowed), or '' when blank / invalid. */
  function readPctInput(input) {
    const s = input && input.value != null ? String(input.value).trim() : '';
    if (!s) return '';
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? String(Math.round(n * 100) / 100) : '';
  }

  async function loadFilterOptions() {
    const database = databaseSelect ? databaseSelect.value : 'KOL';
    loadBookSizeOptions(database); // slower list; loads on its own so it doesn't hold up the others
    try {
      const [salesRes, clientRes] = await Promise.all([
        fetch(`${CONFIG.apiBaseUrl}/job-card/filters/sales-persons?database=${encodeURIComponent(database)}`),
        fetch(`${CONFIG.apiBaseUrl}/job-card/filters/client-names?database=${encodeURIComponent(database)}`)
      ]);
      const salesData = salesRes.ok ? await salesRes.json() : [];
      const clientData = clientRes.ok ? await clientRes.json() : [];
      salesPersonList = Array.isArray(salesData) ? salesData : [];
      clientNameFullList = Array.isArray(clientData) ? clientData : [];
    } catch (e) {
      console.warn('Filter options load failed:', e.message);
    }
  }

  /** The filters at the top of the page, except the job date and database. */
  function readFilterParams() {
    const params = new URLSearchParams();
    const jobBookingNo = (jobBookingNoInput && jobBookingNoInput.value) ? jobBookingNoInput.value.trim() : '';
    const clientName = (clientNameInput && clientNameInput.value) ? clientNameInput.value.trim() : '';
    const salesPersonText = (salesPersonInput && salesPersonInput.value) ? salesPersonInput.value.trim() : '';
    const salesPersonMatch = salesPersonList.find(s => (s.ledgerName || '').trim() === salesPersonText);
    const salesPersonID = salesPersonMatch ? String(salesPersonMatch.ledgerID) : '';
    const jobStatus = (jobStatusSelect && jobStatusSelect.value) ? String(jobStatusSelect.value) : 'all';
    if (jobBookingNo) params.set('jobBookingNo', jobBookingNo);
    if (clientName) params.set('clientName', clientName);
    if (salesPersonID) params.set('salesPersonID', salesPersonID);
    if (jobStatus !== 'all') params.set('jobStatus', jobStatus);
    // Book filters: pages / forms ranges and book size of the main text component
    const bookFilters = {
      minPages: readCountInput(minPagesInput),
      maxPages: readCountInput(maxPagesInput),
      bookSize: normalizeBookSize(bookSizeInput && bookSizeInput.value),
      minForms: readCountInput(minFormsInput),
      maxForms: readCountInput(maxFormsInput),
      // GPN Qty below this % of BindingProdQty
      gpnBelowPct: readPctInput(gpnBelowPctInput)
    };
    Object.keys(bookFilters).forEach(k => { if (bookFilters[k] !== '') params.set(k, bookFilters[k]); });
    return params;
  }

  async function searchJobs() {
    const params = readFilterParams();
    const rangeVal = (jobDateRangeSelect && jobDateRangeSelect.value) ? String(jobDateRangeSelect.value) : 'all';
    const database = databaseSelect ? databaseSelect.value : 'KOL';
    // Date range filter: send fromJobDate/toJobDate only when not "All"
    if (rangeVal === 'custom') {
      const fromVal = jobDateFromInput ? jobDateFromInput.value : '';
      const toVal = jobDateToInput ? jobDateToInput.value : '';
      if (fromVal) params.set('fromJobDate', fromVal);
      if (toVal) params.set('toJobDate', toVal);
    } else if (rangeVal !== 'all') {
      const days = parseInt(rangeVal, 10);
      if (!Number.isNaN(days) && days > 0) {
        const now = new Date();
        // Use UTC to avoid timezone date-shifts when backend parses YYYY-MM-DD
        const to = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
        const from = new Date(to);
        from.setUTCDate(from.getUTCDate() - days);
        const fmt = (d) => {
          const y = d.getUTCFullYear();
          const m = String(d.getUTCMonth() + 1).padStart(2, '0');
          const dd = String(d.getUTCDate()).padStart(2, '0');
          return `${y}-${m}-${dd}`;
        };
        params.set('fromJobDate', fmt(from));
        params.set('toJobDate', fmt(to));
      }
    }
    params.set('database', database);

    const prevSearchText = searchBtn ? searchBtn.textContent : '';
    if (searchBtn) { searchBtn.disabled = true; searchBtn.classList.add('loading'); searchBtn.textContent = 'Loading...'; }
    hideMessage();
    selectedSearchRow = null;
    resultsActions.classList.add('hidden');
    selectedJobInfo.textContent = '';
    try {
      const url = `${CONFIG.apiBaseUrl}/job-card/search?${params.toString()}`;
      const res = await fetch(url);
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error(err.error || 'Search failed');
      }
      const data = await res.json();
      searchResults = enrichSearchResults(data.results || []);
      ensureSearchTableFrame();
      renderSearchResultsBody(applyHeaderTextFilters(searchResults));
      resultsSection.classList.remove('hidden');
      if (resultsPlaceholder) resultsPlaceholder.classList.add('hidden');
      requestAnimationFrame(syncFreezePane);
      if (searchResults.length === 0) showMessage('No jobs found. Try different filters.', '');
    } catch (e) {
      showMessage(e.message || 'Search failed.', 'error');
      resultsSection.classList.add('hidden');
      if (resultsPlaceholder) resultsPlaceholder.classList.remove('hidden');
    } finally {
      if (searchBtn) { searchBtn.disabled = false; searchBtn.classList.remove('loading'); searchBtn.textContent = prevSearchText || 'Search'; }
    }
  }

  async function onDownloadJobCardFromTable() {
    if (!selectedSearchRow) return;
    const jobBookingNo = selectedSearchRow.jobBookingNo;
    const type = segmentToType(selectedSearchRow.segmentName);
    const database = databaseSelect ? databaseSelect.value : 'KOL';
    if (!jobBookingNo) {
      showMessage('No job selected.', 'error');
      return;
    }
    const prevDownloadText = downloadJobCardBtn ? downloadJobCardBtn.textContent : '';
    if (downloadJobCardBtn) { downloadJobCardBtn.disabled = true; downloadJobCardBtn.classList.add('loading'); downloadJobCardBtn.textContent = 'Loading...'; }
    hideMessage();
    try {
      const data = await fetchJobData(jobBookingNo, type, database);
      currentJobNumber = jobBookingNo;
      currentJobType = type;
      currentJobJson = data;
      const doc = type === 'packaging' ? buildPackagingPdf(data) : buildCommercialPdf(data);
      const filename = 'JobCard_' + (data.displayId || jobBookingNo).replace(/\s/g, '_') + '.pdf';
      doc.save(filename);
      showMessage('Job card downloaded.', 'success', 2000);
    } catch (e) {
      showMessage(e.message || 'Download failed.', 'error');
    } finally {
      if (downloadJobCardBtn) { downloadJobCardBtn.disabled = false; downloadJobCardBtn.classList.remove('loading'); downloadJobCardBtn.textContent = prevDownloadText || 'Download Job Card'; }
    }
  }

  async function onDownloadAndPrint() {
    if (!selectedSearchRow) return;
    const jobBookingNo = selectedSearchRow.jobBookingNo;
    const type = segmentToType(selectedSearchRow.segmentName);
    const database = databaseSelect ? databaseSelect.value : 'KOL';
    if (!jobBookingNo) {
      showMessage('No job selected.', 'error');
      return;
    }
    const prevText = downloadAndPrintBtn ? downloadAndPrintBtn.textContent : '';
    if (downloadAndPrintBtn) { downloadAndPrintBtn.disabled = true; downloadAndPrintBtn.classList.add('loading'); downloadAndPrintBtn.textContent = 'Loading...'; }
    hideMessage();
    try {
      const data = await fetchJobData(jobBookingNo, type, database);
      currentJobNumber = jobBookingNo;
      currentJobType = type;
      currentJobJson = data;
      const doc = type === 'packaging' ? buildPackagingPdf(data) : buildCommercialPdf(data);
      const blob = doc.output('blob');
      const url = URL.createObjectURL(blob);
      const win = window.open(url, '_blank');
      if (win) {
        setTimeout(function () {
          try { win.print(); } catch (err) { console.warn('Print failed:', err); }
          URL.revokeObjectURL(url);
        }, 800);
        showMessage('PDF opened for printing.', 'success', 2000);
      } else {
        URL.revokeObjectURL(url);
        showMessage('Allow pop-ups to open PDF in print window, or use Download Job Card.', 'error');
      }
    } catch (e) {
      showMessage(e.message || 'Failed.', 'error');
    } finally {
      if (downloadAndPrintBtn) { downloadAndPrintBtn.disabled = false; downloadAndPrintBtn.classList.remove('loading'); downloadAndPrintBtn.textContent = prevText || 'Download & Print'; }
    }
  }

  function unselectRow() {
    document.querySelectorAll('.results-table tbody tr.result-row.selected').forEach(r => r.classList.remove('selected'));
    selectedSearchRow = null;
    resultsActions.classList.add('hidden');
    selectedJobInfo.textContent = '';
  }

  function escapeCsvCell(value) {
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (/[",\n\r]/.test(str)) return '"' + str.replace(/"/g, '""') + '"';
    return str;
  }

  function exportResultsToExcel() {
    const rows = applyHeaderFilters(searchResults);
    if (!rows || rows.length === 0) {
      showMessage('No rows to export. Run a search first.', 'error');
      return;
    }

    const headers = SEARCH_COLUMNS.map(col => col.label);
    const csvRows = [headers.map(escapeCsvCell).join(',')];

    rows.forEach(row => {
      const cells = SEARCH_COLUMNS.map(col => escapeCsvCell(formatSearchCell(row, col.key)));
      csvRows.push(cells.join(','));
    });

    // Totals row for qty columns (matches on-screen totals)
    const sumCols = SEARCH_COLUMNS.filter(c => c.sum);
    if (sumCols.length > 0) {
      const sums = {};
      sumCols.forEach(col => { sums[col.key] = 0; });
      rows.forEach(row => {
        sumCols.forEach(col => {
          const num = parseFloat(getSearchRowValue(row, col.key));
          if (!Number.isNaN(num)) sums[col.key] += num;
        });
      });
      const totalCells = SEARCH_COLUMNS.map((col, idx) => {
        if (idx === 0) return escapeCsvCell('Total');
        if (col.sum) {
          const total = sums[col.key];
          return escapeCsvCell(Number.isInteger(total) ? String(total) : total.toFixed(2));
        }
        return '';
      });
      csvRows.push(totalCells.join(','));
    }

    const blob = new Blob(['\ufeff' + csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const db = databaseSelect ? databaseSelect.value : 'KOL';
    link.href = url;
    link.download = 'JobCard_Search_' + db + '_' + stamp + '.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showMessage('Exported ' + rows.length + ' row(s) to Excel.', 'success', 2000);
  }

  // ---------------------------------------------------------------------------
  // Detailed report: every job card field of the jobs in a date range, as one Excel file.
  // The dates are asked for each time; the other filters at the top of the page also apply.
  // ---------------------------------------------------------------------------
  const REPORT_MAX_JOBS = 500;
  const REPORT_PARALLEL = 6; // job cards loaded at the same time; keeps the ERP responsive
  const REPORT_SEARCH_PCT = 15; // share of the progress bar for finding the jobs
  const EXCELJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
  let reportAbort = null; // set while a report is being prepared
  let excelJsLoading = null;

  /** The Excel library is large, so it is only loaded when a report is asked for. */
  function loadExcelJs() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    if (!excelJsLoading) {
      excelJsLoading = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = EXCELJS_URL;
        s.onload = () => resolve(window.ExcelJS);
        s.onerror = () => { excelJsLoading = null; s.remove(); reject(new Error('Could not load the Excel library. Check the internet connection.')); };
        document.head.appendChild(s);
      });
    }
    return excelJsLoading;
  }

  async function fetchReportJson(path, params, signal) {
    const res = await fetch(`${CONFIG.apiBaseUrl}${path}?${params.toString()}`, { signal });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || err.error || ('Server error ' + res.status));
    }
    return res.json();
  }

  function fetchReportJobCard(row, database, signal) {
    return fetchReportJson('/job-card', new URLSearchParams({
      jobNumber: row.jobBookingNo,
      type: segmentToType(row.segmentName),
      database,
      report: '1' // light version, safe to load several at a time; GPN / delivered qty come from the search row
    }), signal);
  }

  /** Active page filters in words, so it is clear what the report will cover. */
  function describeReportFilters() {
    const params = readFilterParams();
    const range = (name, a, b) => {
      const lo = params.get(a), hi = params.get(b);
      if (lo == null && hi == null) return null;
      return name + ' ' + (lo != null && hi != null ? lo + '–' + hi : lo != null ? lo + ' or more' : 'up to ' + hi);
    };
    const parts = [
      params.get('jobBookingNo') && 'Job No ' + params.get('jobBookingNo'),
      params.get('clientName'),
      params.get('salesPersonID') && 'Sales Person ' + salesPersonInput.value.trim(),
      params.get('jobStatus') && jobStatusSelect.options[jobStatusSelect.selectedIndex].text,
      range('Pages', 'minPages', 'maxPages'),
      params.get('bookSize') && 'Book Size ' + params.get('bookSize'),
      range('Forms', 'minForms', 'maxForms'),
      params.get('gpnBelowPct') && 'GPN below ' + params.get('gpnBelowPct') + '%'
    ].filter(Boolean);
    const db = databaseSelect ? databaseSelect.value : 'KOL';
    return db + ' jobs' + (parts.length ? ' with the page filters: ' + parts.join(', ') : ', no other filters') + '. Maximum ' + REPORT_MAX_JOBS + ' jobs per report.';
  }

  function showReportError(text) {
    const el = $('reportError');
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
  }

  function showReportProgress(pct, stage) {
    const whole = Math.min(100, Math.floor(pct));
    $('reportBar').value = whole;
    $('reportPct').textContent = whole + '%';
    if (stage) $('reportStage').textContent = stage;
  }

  function setReportRunning(running) {
    ['reportFrom', 'reportTo', 'reportStartBtn'].forEach(id => { $(id).disabled = running; });
    $('reportCancelBtn').textContent = running ? 'Cancel' : 'Close';
    $('reportProgress').classList.toggle('hidden', !running);
  }

  function openReportDialog() {
    showReportError('');
    setReportRunning(false);
    $('reportFilters').textContent = describeReportFilters();
    $('reportDialog').showModal();
  }

  /** Jobs booked in the date range, with the page's other filters. Throws when there are none or too many. */
  async function findReportJobs(params, signal) {
    // The server gives no progress for a search, so the bar moves by elapsed time (a wide search takes about 20 s)
    const started = Date.now();
    const tick = setInterval(() => {
      showReportProgress(REPORT_SEARCH_PCT * (1 - Math.exp(-(Date.now() - started) / 10000)));
    }, 300);
    let data;
    try {
      data = await fetchReportJson('/job-card/search', params, signal);
    } finally {
      clearInterval(tick);
    }
    const rows = (data.results || []).filter(r => r.jobBookingNo);
    const tooMany = data.truncated || rows.length >= 1000;
    if (tooMany || rows.length > REPORT_MAX_JOBS) {
      throw new Error((tooMany ? 'There are 1,000 or more jobs in these dates' : 'These dates have ' + rows.length + ' jobs')
        + ', and one report can have at most ' + REPORT_MAX_JOBS + '. Choose a shorter date range, or use the filters on the page.');
    }
    if (!rows.length) throw new Error('No jobs found for these dates and filters.');
    return rows;
  }

  async function runDetailedReport(from, to) {
    const database = databaseSelect ? databaseSelect.value : 'KOL';
    const params = readFilterParams();
    params.set('fromJobDate', from);
    params.set('toJobDate', to);
    params.set('database', database);

    const abort = new AbortController();
    reportAbort = abort;
    showReportError('');
    setReportRunning(true);
    showReportProgress(0, 'Finding jobs…');
    try {
      const excelReady = loadExcelJs();
      excelReady.catch(() => abort.abort()); // no point loading job cards without it
      let rows;
      try {
        rows = await findReportJobs(params, abort.signal);
      } catch (e) {
        if (abort.signal.aborted) { await excelReady; return; } // cancelled, unless the library failed
        throw e;
      }

      const total = rows.length;
      const cards = new Array(total);
      const failed = [];
      let done = 0;
      let next = 0;
      const showLoaded = () => showReportProgress(REPORT_SEARCH_PCT + (98 - REPORT_SEARCH_PCT) * done / total, 'Loading job cards: ' + done + ' of ' + total);
      const worker = async () => {
        while (next < total && !abort.signal.aborted) {
          const i = next++;
          const row = rows[i];
          for (let attempt = 1; attempt <= 2; attempt++) {
            try {
              cards[i] = { row, card: await fetchReportJobCard(row, database, abort.signal) };
              break;
            } catch (e) {
              if (abort.signal.aborted) return;
              if (attempt === 2) failed.push({ jobNo: row.jobBookingNo, error: e.message || 'Could not load' });
            }
          }
          done++;
          showLoaded();
        }
      };
      showLoaded();
      await Promise.all(Array.from({ length: Math.min(REPORT_PARALLEL, total) }, worker));
      const ExcelJS = await excelReady;
      if (abort.signal.aborted) return;
      const loaded = cards.filter(Boolean);
      if (!loaded.length) throw new Error('None of the job cards could be loaded: ' + (failed[0] ? failed[0].error : 'unknown error'));

      showReportProgress(98, 'Creating the Excel file…');
      await new Promise(r => setTimeout(r, 50)); // let the text show before the page is busy
      const wb = window.JobCardDetailedReport.buildJobCardReport(ExcelJS, loaded, failed);
      const buffer = await wb.xlsx.writeBuffer();
      if (abort.signal.aborted) return;
      const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'JobCard_Detailed_' + database + '_' + from + '_to_' + to + '.xlsx';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      showReportProgress(100, 'Done');
      $('reportDialog').close();
      if (failed.length) {
        showMessage('Detailed report downloaded with ' + loaded.length + ' of ' + total + ' jobs. '
          + failed.length + ' could not be loaded; they are listed in the "Not Loaded" sheet.', 'error');
      } else {
        showMessage('Detailed report downloaded: ' + loaded.length + (loaded.length === 1 ? ' job.' : ' jobs.'), 'success', 5000);
      }
    } catch (e) {
      showReportError(e.message || 'Could not prepare the detailed report.');
    } finally {
      reportAbort = null;
      setReportRunning(false);
    }
  }

  function setupDetailedReport() {
    const dialog = $('reportDialog');
    const openBtn = $('detailedReportBtn');
    if (!dialog || !openBtn) return;
    openBtn.addEventListener('click', openReportDialog);
    $('reportCancelBtn').addEventListener('click', () => {
      if (reportAbort) reportAbort.abort(); else dialog.close();
    });
    dialog.addEventListener('cancel', (e) => { if (reportAbort) e.preventDefault(); }); // Esc must not hide a running report
    $('reportForm').addEventListener('submit', (e) => {
      e.preventDefault();
      if (reportAbort) return;
      const from = $('reportFrom').value;
      const to = $('reportTo').value;
      if (!from || !to) return showReportError('Choose both the From and To job dates.');
      if (from > to) return showReportError('The From date is after the To date.');
      runDetailedReport(from, to);
    });
  }

  function clearAllFilters() {
    if (jobBookingNoInput) jobBookingNoInput.value = '';
    if (clientNameInput) clientNameInput.value = '';
    if (salesPersonInput) salesPersonInput.value = '';
    if (jobDateRangeSelect) jobDateRangeSelect.value = 'all';
    if (jobDateFromInput) jobDateFromInput.value = '';
    if (jobDateToInput) jobDateToInput.value = '';
    if (customDateRangeGroup) customDateRangeGroup.classList.add('hidden');
    if (jobStatusSelect) jobStatusSelect.value = 'all';
    [minPagesInput, maxPagesInput, bookSizeInput, minFormsInput, maxFormsInput, gpnBelowPctInput].forEach(el => { if (el) el.value = ''; });
    if (bookSizeListBox) bookSizeListBox.classList.remove('open');
    headerTextFilters = {};
    headerMinMaxFilters = {};
    if (resultsThead) {
      resultsThead.querySelectorAll('input.header-filter-input').forEach(inp => { inp.value = ''; });
    }
    refreshClearButtons();
    if (clientNameListBox) clientNameListBox.classList.remove('open');
    if (salesPersonListBox) salesPersonListBox.classList.remove('open');
    if (searchResults && searchResults.length) {
      selectedSearchRow = null;
      resultsActions.classList.add('hidden');
      selectedJobInfo.textContent = '';
      renderSearchResultsBody(applyHeaderFilters(searchResults));
    }
    hideMessage();
  }

  const advancedSearchBtn = $('advancedSearchBtn');
  const searchSection = document.querySelector('.search-section');
  if (advancedSearchBtn && searchSection) {
    advancedSearchBtn.addEventListener('click', () => {
      const isOpen = searchSection.classList.toggle('advanced-open');
      advancedSearchBtn.setAttribute('aria-expanded', isOpen);
      advancedSearchBtn.textContent = isOpen ? 'Hide advanced' : 'Advanced Search';
    });
  }

  if (searchBtn) searchBtn.addEventListener('click', searchJobs);
  const clearFiltersBtn = $('clearFiltersBtn');
  if (clearFiltersBtn) clearFiltersBtn.addEventListener('click', clearAllFilters);
  const filterInputs = [jobBookingNoInput, clientNameInput, salesPersonInput,
    minPagesInput, maxPagesInput, bookSizeInput, minFormsInput, maxFormsInput, gpnBelowPctInput];
  filterInputs.forEach(el => {
    if (el) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') searchJobs(); });
  });
  if (databaseSelect) databaseSelect.addEventListener('change', loadFilterOptions);
  if (jobDateRangeSelect && customDateRangeGroup) {
    jobDateRangeSelect.addEventListener('change', () => {
      customDateRangeGroup.classList.toggle('hidden', jobDateRangeSelect.value !== 'custom');
    });
  }
  loadFilterOptions();
  setupExcelDropdowns();
  [clientNameListBox, salesPersonListBox, bookSizeListBox].forEach(keepDropdownListOnScreen);
  setupClearButtons();
  setupFormatToolbar();
  window.addEventListener('resize', () => {
    if (searchTableFrameReady) syncFreezePane();
  });
  if (downloadJobCardBtn) downloadJobCardBtn.addEventListener('click', onDownloadJobCardFromTable);
  if (downloadAndPrintBtn) downloadAndPrintBtn.addEventListener('click', onDownloadAndPrint);
  if (unselectRowBtn) unselectRowBtn.addEventListener('click', unselectRow);
  const exportExcelBtn = $('exportExcelBtn');
  if (exportExcelBtn) exportExcelBtn.addEventListener('click', exportResultsToExcel);
  setupDetailedReport();
  downloadBtn.addEventListener('click', downloadPdf);
  viewJsonBtn.addEventListener('click', toggleJsonPreview);
})();

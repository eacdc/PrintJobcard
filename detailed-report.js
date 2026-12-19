/**
 * Detailed job card report (Excel).
 * Turns the job card data of many jobs into one workbook: a "Combined" sheet (one row per
 * component, lists joined as text) followed by one sheet per section of the job card, where
 * every field has its own column and every row carries the Job No.
 *
 * buildJobCardReport(ExcelJS, jobs, failed) -> ExcelJS workbook
 *   jobs:   [{ row: <search result row>, card: <GET /job-card response> }]
 *   failed: [{ jobNo, error }]
 */
(function (root) {
  'use strict';

  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const MAX_CELL = 32000; // Excel allows 32,767 characters in a cell

  /** Text as shown on the job card; placeholders ("-", "undefined", "null") become blank. */
  function txt(v) {
    if (v == null) return null;
    const s = String(v).trim();
    if (!s || s === '-' || s === 'undefined' || s === 'null') return null;
    return s.length > MAX_CELL ? s.slice(0, MAX_CELL) + '…' : s;
  }

  /** "6000 PCS" → 6000, "465.59999999999997" → 465.6. Text that is not a plain number stays text. */
  function num(v) {
    const s = txt(v);
    if (s == null) return null;
    const m = /^(-?[\d,]*\.?\d+)(?:\s*pcs\.?)*$/i.exec(s);
    const n = m ? Number(m[1].replace(/,/g, '')) : NaN;
    return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : s;
  }

  /** The date / time written in the text, as a real Excel date (no timezone shift). */
  function date(v) {
    const s = txt(v);
    if (s == null) return null;
    let m;
    const make = (y, mo, d, h, mi, se, ap) => {
      h = +h || 0;
      if (ap) h = (h % 12) + (/p/i.test(ap) ? 12 : 0);
      const dt = new Date(Date.UTC(+y, mo, +d, h, +mi || 0, +se || 0));
      // the ERP stores "no date" as 1900-01-01
      return +y <= 1900 || Number.isNaN(dt.getTime()) ? null : dt;
    };
    const time = '(?:[ T,]+(\\d{1,2}):(\\d{2})(?::(\\d{2}))?(?:\\.\\d+)?\\s*([ap]m)?)?';
    // 23-Nov-2026 [09:40:57 AM]
    if ((m = new RegExp('^(\\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ](\\d{4})' + time, 'i').exec(s)) && m[2].toLowerCase() in MONTHS) {
      return make(m[3], MONTHS[m[2].toLowerCase()], m[1], m[4], m[5], m[6], m[7]);
    }
    // Tue Dec 01 2026 00:00:00 GMT+0000
    if ((m = new RegExp('^[A-Za-z]{3} ([A-Za-z]{3}) (\\d{1,2}) (\\d{4})' + time, 'i').exec(s)) && m[1].toLowerCase() in MONTHS) {
      return make(m[3], MONTHS[m[1].toLowerCase()], m[2], m[4], m[5], m[6], m[7]);
    }
    // 2026-12-19 13:19:45
    if ((m = new RegExp('^(\\d{4})-(\\d{2})-(\\d{2})' + time, 'i').exec(s))) return make(m[1], +m[2] - 1, m[3], m[4], m[5], m[6], m[7]);
    // 16/12/2026, 08:15:36 pm (Indian format from the API)
    if ((m = new RegExp('^(\\d{1,2})/(\\d{1,2})/(\\d{4}),' + time, 'i').exec(s))) return make(m[3], +m[2] - 1, m[1], m[4], m[5], m[6], m[7]);
    return s;
  }

  /** UTC timestamp from the search → Indian time, matching the dates on the job card. */
  function istDate(iso) {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? txt(iso) : new Date(Math.floor(d.getTime() / 1000) * 1000 + 330 * 60000);
  }

  const first = (...vals) => {
    for (const v of vals) if (v != null && v !== '') return v;
    return null;
  };

  /** "Form Details:Front & Back & Impressions:3000" → ["Front & Back", "3000"] */
  function splitImpressions(s) {
    const m = /^(?:Form Details:(.*) & )?Impressions:(.*)$/.exec(txt(s) || '');
    return m ? [txt(m[1]), num(m[2])] : [txt(s), null];
  }

  /** Both kinds of job card brought to one shape. */
  function normalizeJob({ row, card }) {
    row = row || {};
    const commercial = card.type === 'commercial';
    const h = card.header || {};
    const ji = card.jobInfo || {};
    const gi = card.generalInfo || {};
    const dd = card.deliveryDetails || {};
    const foot = card.footer || {};
    const jobNo = row.jobBookingNo || card.jobNumber;

    const job = {
      jobNo,
      cardType: commercial ? 'Commercial' : 'Packaging',
      segment: txt(row.segmentName),
      status: txt(row.status),
      soNo: first(txt(h.soNo), txt(row.salesOrderNo)),
      jobDate: date(commercial ? h.jobDocketDate : h.jobDate),
      estNo: txt(h.estNo),
      quotationNo: txt(gi.quotationNo),
      delDate: date(commercial ? h.deliveryDate : h.delDate),
      orderQty: num(commercial ? h.orderQty : h.quantity),
      soQty: num(commercial ? h.jobQty : h.soQuantity),
      clientName: first(txt(commercial ? gi.clientName : ji.clientName), txt(row.clientName)),
      consignee: txt(ji.consignee),
      jobName: first(txt(commercial ? gi.jobName : ji.jobName), txt(row.jobName)),
      salesPerson: first(txt(commercial ? gi.salesPerson : ji.salesPerson), txt(row.salesPersonName)),
      coordinator: first(txt(commercial ? gi.executive : ji.coordinator), txt(row.coordinatorName)),
      category: first(txt(ji.category), txt(row.categoryName)),
      itemType: txt(commercial ? gi.itemType : ji.ProductHSNName),
      poNo: txt(commercial ? gi.poNo : ji.poNo),
      poDate: date(commercial ? gi.poDate : ji.poDate),
      priority: txt(commercial ? gi.jobPriority : ji.jobPriority),
      jobType: first(txt(ji.jobType), txt(row.jobType)),
      jobSize: txt(commercial ? gi.closeSize : ji.jobSizeMm),
      productCode: first(txt(ji.productCode), txt(row.productCode)),
      pcCode: txt(ji.pcCode),
      refPcCode: first(txt(ji.refPcCode), txt(h.refProductMasterCode), txt(row.refProductMasterCode)),
      erpCode: txt(gi.erpCode),
      jobCardRemarks: txt(gi.jobCardRemarks),
      soRemarks: txt(gi.salesOrderRemarks),
      gpnQty: num(first(row.gpnQty, dd.gpnQty)),
      deliveredQty: num(first(row.deliveredQty, dd.deliveredQty)),
      lastDelivery: row.deliveryDate ? istDate(row.deliveryDate) : null,
      preparedBy: txt(foot.preparedBy),
      checkedBy: txt(foot.checkedBy),
      approvedBy: txt(foot.approved),
      printedOn: date(foot.printDateAndTime),
      modifiedOn: date(foot.modifiedDate)
    };
    const tag = { jobNo, clientName: job.clientName, jobName: job.jobName };

    const mapOp = (component) => (o) => ({
      ...tag, component, sn: num(o.sn), operation: txt(o.operationName), schMachine: txt(o.scheduleMachineName),
      schQty: num(o.scheduleQty), employee: txt(o.employeeName), proMachine: txt(o.proMachineName), proQty: num(o.proQty),
      date: date(o.date), status: txt(o.status), remark: txt(o.remark), toolCode: txt(o.toolCode), refNo: txt(o.refNo)
    });
    const mapPaper = (component) => (p) => ({
      ...tag, component, paperCode: txt(p.itemCode), paperName: txt(p.itemName), paperSize: txt(p.paperSize),
      totalSheets: num(p.totalSheets), cutSize: txt(p.cutSize), cuts: num(p.cuts), finalQty: num(p.finalQty), weight: num(p.itemWeight)
    });

    const source = (commercial ? card.parts : card.components) || [];
    const components = source.map((c, i) => {
      const name = txt(c.partName) || 'Component ' + (i + 1);
      if (commercial) {
        const [style, impressions] = splitImpressions(c.printingImpressions);
        return {
          info: {
            ...tag, compNo: i + 1, component: name, contentNo: txt(c.qrCode), closeSize: txt(c.closeSize), compQty: num(c.quantity),
            machine: txt(c.machine), printingStyle: style, impressions, frontColor: txt(c.colour), ups: num(c.ups), paperBy: txt(c.paperBy),
            paperName: txt(c.paperType), sheetsFull: num(c.sheetsFull), cutSize: txt(c.cutSize), sheetsCut: num(c.sheetsCut), weight: num(c.kgs)
          },
          papers: [],
          operations: (c.operations || []).map(mapOp(name)),
          materials: (c.processMaterials || []).map(m => ({
            ...tag, component: name, operation: txt(m.processName), material: txt(m.itemName), qty: num(m.reqQty), unit: txt(m.unit)
          }))
        };
      }
      const cj = c.jobInfo || {};
      const pd = c.printDetails || {};
      const papers = (c.paperDetails || []).map(mapPaper(name));
      const join = (key) => {
        const vals = papers.map(p => p[key]).filter(v => v != null);
        return vals.length <= 1 ? first(...vals) : vals.join('; ');
      };
      return {
        info: {
          ...tag, compNo: i + 1, component: name, contentNo: txt(c.jobCardContentNo), contentName: txt(cj.contentName), closeSize: txt(cj.jobSizeMm),
          compQty: num((c.header || {}).quantity), machine: txt(pd.machineName), printingStyle: txt(pd.printingStyle), impressions: num(pd.impressions),
          plateQty: num(pd.plateQty), plateType: txt(cj.plateType), finishedFormat: txt(cj.finishedFormat), orientation: txt(pd.reverseTuckIn),
          frontColor: txt(pd.frontColor), spFrontColor: txt(pd.spFrontColor), backColor: txt(pd.backColor), spBackColor: txt(pd.spBackColor),
          gripper: txt(pd.gripperMm), onlineCoating: txt(pd.onlineCoating), processSize: txt(pd.processSize), ups: num(cj.ups), paperBy: txt(cj.paperBy),
          actualSheets: num(cj.actualSheets), processWaste: num(cj.processWaste), makeReadyWaste: num(cj.makeReadyWaste), totalReqSheets: num(cj.totalReqSheets),
          paperCode: join('paperCode'), paperName: join('paperName'), paperSize: join('paperSize'), sheetsFull: join('totalSheets'), cutSize: join('cutSize'),
          cuts: join('cuts'), sheetsCut: join('finalQty'), weight: join('weight'),
          soiRemark: txt(pd.soiRemark), remark: txt(pd.remark), specialInstr: txt(pd.specialInstr), jobReference: txt(pd.jobReference)
        },
        papers,
        operations: (c.operationDetails || []).map(mapOp(name)),
        materials: (c.allocatedMaterials || []).map(m => ({
          ...tag, component: name, operation: txt(m.operationName), material: txt(m.material), qty: num(m.qty), unit: txt(m.unit)
        }))
      };
    });

    return {
      job,
      components,
      paperFlow: (card.paperFlow || []).map(f => ({
        ...tag, component: txt(f.compName), stage: txt(f.stage), voucherNo: txt(f.voucherNo), voucherDate: date(f.voucherDate),
        itemCode: txt(f.itemCode), itemName: txt(f.itemName), qty: num(f.qty)
      })),
      deliveries: (card.deliveryBreakdown || []).map(d => ({
        ...tag, voucherNo: txt(d.voucherNo), qty: num(d.dispatchQty), date: date(d.deliverydate)
      })),
      batches: (card.batchDetails || []).map(b => ({
        ...tag, qty: num(b.quantity), batchNo: txt(b.batchNo), mfgDate: date(b.mfgDate), expDate: date(b.expDate)
      })),
      corrugation: (card.corrugationDetails || []).map(c => ({
        ...tag, plyNo: num(c.plyNo), flute: txt(c.flute), itemCode: txt(c.itemCode), itemName: txt(c.itemDetails),
        deckle: txt(c.dechleSize), cutSize: txt(c.cutSize), weight: num(c.weightGm), sheets: num(c.sheets)
      })),
      gangJobs: (card.gangJobs || []).map(g => ({
        ...tag, gangJobNo: txt(g.jobBookingNo), qty: num(g.quantity), gangUps: num(g.gangUps), contentNo: txt(g.jobCardContentNo)
      })),
      gangPaper: (card.gangPaperDetails || []).map(mapPaper(null)),
      qc: (card.rawMaterialQCDetails || []).map(q => ({
        ...tag, qaDate: date(q.qaDate), detailId: num(q.transactionDetailId), itemName: txt(q.itemName), voucherNo: txt(q.voucherNo),
        auditDate: date(q.auditDate), remark: txt(q.remarks), overall: txt(q.overallStatus)
      }))
    };
  }

  // Column: [key, heading, width, 'n' number | 'd' date | 't' date + time | undefined text]
  const JOB_COLS = [
    ['jobNo', 'Job No', 17], ['cardType', 'Card Type', 12], ['segment', 'Segment', 14], ['status', 'Job Status', 11], ['soNo', 'SO No', 17],
    ['jobDate', 'Job Date', 12, 'd'], ['estNo', 'Est No', 10], ['quotationNo', 'Quotation No', 13], ['delDate', 'Delivery Date', 13, 'd'],
    ['orderQty', 'Order Qty', 11, 'n'], ['soQty', 'SO / Job Qty', 12, 'n'], ['clientName', 'Client Name', 32], ['consignee', 'Consignee', 32],
    ['jobName', 'Job Name', 40], ['salesPerson', 'Sales Person', 18], ['coordinator', 'Coordinator / Executive', 18], ['category', 'Category', 24],
    ['itemType', 'Item Type (HSN)', 32], ['poNo', 'PO No', 20], ['poDate', 'PO Date', 12, 'd'], ['priority', 'Job Priority', 11], ['jobType', 'Job Type', 11],
    ['jobSize', 'Job Size (mm)', 28], ['productCode', 'Product Code', 15], ['pcCode', 'PC Code', 16], ['refPcCode', 'Ref PC Code', 13], ['erpCode', 'ERP Code', 11],
    ['jobCardRemarks', 'Job Card Remarks', 28], ['soRemarks', 'Sales Order Remarks', 28], ['gpnQty', 'GPN Qty', 11, 'n'], ['deliveredQty', 'Delivered Qty', 12, 'n'],
    ['lastDelivery', 'Last Delivered On', 18, 't'], ['preparedBy', 'Prepared By', 16], ['checkedBy', 'Checked By', 13], ['approvedBy', 'Approved By', 14],
    ['printedOn', 'Print Date & Time', 18, 't'], ['modifiedOn', 'Modified Date', 18, 't']
  ];
  const TAG_COLS = [['jobNo', 'Job No', 17], ['clientName', 'Client Name', 30], ['jobName', 'Job Name', 36]];
  const COMP_ONLY_COLS = [
    ['compNo', 'Component No', 11, 'n'], ['component', 'Component', 22], ['contentNo', 'Job Card Content No', 21], ['contentName', 'Content Name', 22],
    ['closeSize', 'Close Size', 28], ['compQty', 'Component Qty', 12, 'n'], ['machine', 'Machine', 20], ['printingStyle', 'Printing Style / Form Details', 24],
    ['impressions', 'Impressions', 12, 'n'], ['plateQty', 'Plate Qty', 9, 'n'], ['plateType', 'Plate Type', 20], ['finishedFormat', 'Finished Format', 15],
    ['orientation', 'Reverse Tuck In / Orientation', 22], ['frontColor', 'Front Color', 30], ['spFrontColor', 'Sp. Front Color', 18], ['backColor', 'Back Color', 26],
    ['spBackColor', 'Sp. Back Color', 18], ['gripper', 'Gripper (mm)', 16], ['onlineCoating', 'Online Coating', 15], ['processSize', 'Process Size', 15],
    ['ups', 'Ups', 7, 'n'], ['paperBy', 'Paper By', 10], ['actualSheets', 'Actual Sheets', 11, 'n'], ['processWaste', 'Process Waste', 11, 'n'],
    ['makeReadyWaste', 'Make Ready Waste', 12, 'n'], ['totalReqSheets', 'Total Req. Sheets', 12, 'n'], ['paperCode', 'Paper Code', 12], ['paperName', 'Paper', 42],
    ['paperSize', 'Paper Size', 14], ['sheetsFull', 'Sheets (Full)', 11, 'n'], ['cutSize', 'Cut Size', 14], ['cuts', 'Cuts', 7, 'n'],
    ['sheetsCut', 'Sheets (Cut) / Final Qty', 13, 'n'], ['weight', 'Paper Weight (Kg)', 12, 'n'], ['soiRemark', 'S.O.I. Remark', 18], ['remark', 'Remark', 26],
    ['specialInstr', 'Special Instructions', 26], ['jobReference', 'Job Reference', 34]
  ];
  const PAPER_COLS = [
    ['paperCode', 'Item Code', 12], ['paperName', 'Item Name', 44], ['paperSize', 'Paper Size', 14], ['totalSheets', 'Total Sheets', 11, 'n'],
    ['cutSize', 'Cut Size', 14], ['cuts', 'Cuts', 7, 'n'], ['finalQty', 'Final Qty', 11, 'n'], ['weight', 'Item Weight', 12, 'n']
  ];
  const COMPONENT = ['component', 'Component', 22];

  const pad = (n) => String(n).padStart(2, '0');
  const show = (v) => v instanceof Date ? pad(v.getUTCDate()) + '-' + pad(v.getUTCMonth() + 1) + '-' + v.getUTCFullYear() : (v == null ? '' : String(v));
  /** One line per list entry, blanks left out: "Printing | CD102 | Qty 1854 | Complete". */
  const lines = (list, parts) => txt(list.map(x => parts(x).map(show).filter(Boolean).join(' | ')).join('\n'));
  const label = (name, v) => v == null ? null : name + ' ' + show(v);

  function combinedRows(n) {
    const names = new Set(n.components.map(c => c.info.component));
    const orphanFlow = n.paperFlow.filter(f => !names.has(f.component));
    const flowText = (list) => lines(list, f => [f.stage, f.voucherNo, f.voucherDate, f.itemCode, f.itemName, label('Qty', f.qty)]);
    const jobLists = {
      deliveryText: lines(n.deliveries, d => [d.voucherNo, d.date, label('Qty', d.qty)]),
      batchText: lines(n.batches, b => [b.batchNo, label('Qty', b.qty), label('Mfg', b.mfgDate), label('Exp', b.expDate)]),
      corrText: lines(n.corrugation, c => [label('Ply', c.plyNo), label('Flute', c.flute), c.itemCode, c.itemName, label('Deckle', c.deckle), label('Cut', c.cutSize), label('Wt(gm)', c.weight), label('Sheets', c.sheets)]),
      gangText: lines(n.gangJobs, g => [g.gangJobNo, label('Qty', g.qty), label('Ups', g.gangUps), g.contentNo]),
      gangPaperText: lines(n.gangPaper, p => [p.paperCode, p.paperName, p.paperSize, label('Sheets', p.totalSheets), label('Cut', p.cutSize), label('Cuts', p.cuts), label('Final Qty', p.finalQty), label('Wt', p.weight)]),
      qcText: lines(n.qc, q => [q.qaDate, q.itemName, q.voucherNo, q.overall, q.remark])
    };
    const comps = n.components.length ? n.components : [{ info: {}, operations: [], materials: [] }];
    return comps.map((c, i) => ({
      ...c.info,
      ...n.job,
      opsText: lines(c.operations, o => [o.operation, o.proMachine || o.schMachine, label('Sch', o.schQty), label('Pro', o.proQty), o.employee, o.date, o.status, o.remark, label('Tool', o.toolCode), label('Ref', o.refNo)]),
      matText: lines(c.materials, m => [m.operation, m.material, [show(m.qty), m.unit].filter(Boolean).join(' ')]),
      flowText: flowText(n.paperFlow.filter(f => f.component === c.info.component).concat(i === 0 ? orphanFlow : [])),
      ...jobLists
    }));
  }

  const FILLS = { job: 'FF1F4E79', comp: 'FF375623', list: 'FF7F6000' };
  const NUM_FMT = { n: '#,##0.###', d: 'dd-mmm-yyyy', t: 'dd-mmm-yyyy hh:mm' };

  function addSheet(wb, name, groups, rows, opts = {}) {
    if (!rows.length) return;
    const cols = groups.flatMap(([fill, list]) => list.map(([key, heading, width, type]) => ({ key, heading, width, type, fill })));
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
    ws.columns = cols.map(c => ({ key: c.key, header: c.heading, width: c.width }));
    cols.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      if (c.type) col.numFmt = NUM_FMT[c.type];
      col.alignment = { vertical: 'top', wrapText: c.fill === 'list' };
    });
    rows.forEach(r => ws.addRow(r));
    // whole numbers must not show a trailing dot ("6,000.")
    cols.forEach((c, i) => {
      if (c.type !== 'n') return;
      for (let r = 2; r <= rows.length + 1; r++) {
        const cell = ws.getCell(r, i + 1);
        if (Number.isInteger(cell.value)) cell.numFmt = '#,##0';
      }
    });
    const head = ws.getRow(1);
    head.height = 32;
    cols.forEach((c, i) => {
      const cell = head.getCell(i + 1);
      cell.numFmt = 'General';
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILLS[c.fill] } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    if (opts.rowHeight) rows.forEach((r, i) => { ws.getRow(i + 2).height = opts.rowHeight(r); });
  }

  function buildJobCardReport(ExcelJS, jobs, failed) {
    const all = jobs.map(normalizeJob);
    const wb = new ExcelJS.Workbook();
    wb.created = new Date();
    const flat = (pick) => all.flatMap(pick);
    const comps = flat(n => n.components);

    const LIST_COLS = [
      ['opsText', 'Operations', 70], ['matText', 'Materials', 50], ['flowText', 'Paper Flow', 70], ['deliveryText', 'Deliveries', 38], ['corrText', 'Corrugation', 60],
      ['batchText', 'Batch Details', 36], ['gangText', 'Gang Jobs', 40], ['gangPaperText', 'Gang Paper', 50], ['qcText', 'Raw Material QC', 50]
    ];
    const jobKeys = new Set(JOB_COLS.map(c => c[0]));
    addSheet(wb, 'Combined', [['job', JOB_COLS], ['comp', COMP_ONLY_COLS.filter(c => !jobKeys.has(c[0]))], ['list', LIST_COLS]], flat(combinedRows), {
      rowHeight: (r) => {
        const n = Math.max(1, ...LIST_COLS.map(([k]) => (r[k] ? r[k].split('\n').length : 1)));
        return Math.min(400, n * 15 + 3); // Excel's limit is 409
      }
    });
    addSheet(wb, 'Job Details', [['job', JOB_COLS]], all.map(n => n.job));
    addSheet(wb, 'Components', [['job', TAG_COLS], ['comp', COMP_ONLY_COLS]], comps.map(c => c.info));
    addSheet(wb, 'Paper Details', [['job', TAG_COLS], ['comp', [COMPONENT, ...PAPER_COLS]]], comps.flatMap(c => c.papers));
    addSheet(wb, 'Operations', [['job', TAG_COLS], ['comp', [
      COMPONENT, ['sn', 'SN', 6, 'n'], ['operation', 'Operation Name', 30], ['schMachine', 'Schedule Machine', 24], ['schQty', 'Schedule Qty', 11, 'n'], ['employee', 'Employee', 18],
      ['proMachine', 'Pro. Machine', 24], ['proQty', 'Pro. Qty', 11, 'n'], ['date', 'Date', 12, 'd'], ['status', 'Status', 14], ['remark', 'Remark', 30], ['toolCode', 'Tool Code', 12], ['refNo', 'Tool Ref No', 12]
    ]]], comps.flatMap(c => c.operations));
    addSheet(wb, 'Materials', [['job', TAG_COLS], ['comp', [
      COMPONENT, ['operation', 'Operation Name', 30], ['material', 'Material', 46], ['qty', 'Req. Qty', 11, 'n'], ['unit', 'Unit', 9]
    ]]], comps.flatMap(c => c.materials));
    addSheet(wb, 'Paper Flow', [['job', TAG_COLS], ['comp', [
      COMPONENT, ['stage', 'Stage', 18], ['voucherNo', 'Voucher No', 18], ['voucherDate', 'Voucher Date', 13, 'd'], ['itemCode', 'Item Code', 12], ['itemName', 'Item Name', 46], ['qty', 'Qty', 11, 'n']
    ]]], flat(n => n.paperFlow));
    addSheet(wb, 'Deliveries', [['job', TAG_COLS], ['comp', [
      ['voucherNo', 'Voucher No', 18], ['qty', 'Dispatch Qty', 12, 'n'], ['date', 'Delivery Date', 18, 't']
    ]]], flat(n => n.deliveries));
    addSheet(wb, 'Corrugation', [['job', TAG_COLS], ['comp', [
      ['plyNo', 'Ply No', 8, 'n'], ['flute', 'Flute', 9], ['itemCode', 'Item Code', 12], ['itemName', 'Item Details', 44], ['deckle', 'Deckle Size', 12], ['cutSize', 'Cut Size', 12],
      ['weight', 'Weight (gm)', 12, 'n'], ['sheets', 'Sheets', 10, 'n']
    ]]], flat(n => n.corrugation));
    addSheet(wb, 'Batch Details', [['job', TAG_COLS], ['comp', [
      ['qty', 'Quantity', 11, 'n'], ['batchNo', 'Batch No', 18], ['mfgDate', 'Mfg Date', 13, 'd'], ['expDate', 'Exp Date', 13, 'd']
    ]]], flat(n => n.batches));
    addSheet(wb, 'Gang Jobs', [['job', TAG_COLS], ['comp', [
      ['gangJobNo', 'Gang Job No', 18], ['qty', 'Quantity', 11, 'n'], ['gangUps', 'Gang Ups', 10, 'n'], ['contentNo', 'Job Card Content No', 22]
    ]]], flat(n => n.gangJobs));
    addSheet(wb, 'Gang Paper', [['job', TAG_COLS], ['comp', PAPER_COLS]], flat(n => n.gangPaper));
    addSheet(wb, 'Raw Material QC', [['job', TAG_COLS], ['comp', [
      ['qaDate', 'QA Date', 18, 't'], ['detailId', 'Trans. Detail ID', 13, 'n'], ['itemName', 'Item Name', 44], ['voucherNo', 'Voucher No', 18], ['auditDate', 'Audit Date', 18, 't'],
      ['remark', 'Remarks', 34], ['overall', 'Overall Status', 13]
    ]]], flat(n => n.qc));
    addSheet(wb, 'Not Loaded', [['list', [['jobNo', 'Job No', 18], ['error', 'Reason', 60]]]], failed || []);
    return wb;
  }

  const api = { buildJobCardReport, _test: { txt, num, date, istDate, splitImpressions, normalizeJob } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JobCardDetailedReport = api;
})(typeof window !== 'undefined' ? window : globalThis);

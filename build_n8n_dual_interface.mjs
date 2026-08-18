const ORDER_UPLOAD_URL = process.env.ORDER_UPLOAD_URL || 'http://localhost:10008/xh/api/st/importOrder';

export function buildWorkflow(currentPayload) {
  const uuid = () => crypto.randomUUID();
  const oldNodesByName = Object.fromEntries(currentPayload.nodes.map((node) => [node.name, node]));

  const codeStats = `const rows = $input.all().map(item => item.json);
const missingMap = new Map();
const sourceOrders = new Set();
let invalidSalesRows = 0;

for (const row of rows) {
  if (row.area_name) sourceOrders.add(String(row.area_name));
  if (!row.platform_skuid || !row.area_name || !row.warehouse_name) invalidSalesRows += 1;

  if (!row.is_mapped && row.platform_skuid) {
    const platformSkuId = String(row.platform_skuid).trim();
    if (!missingMap.has(platformSkuId)) {
      missingMap.set(platformSkuId, {
        platform_skuid: platformSkuId,
        product_name: row.product_name,
      });
    }
  }
}

return [{
  json: {
    logType: 'SOURCE_CHECK',
    runAt: new Date().toISOString(),
    saleDate: rows[0]?.sale_date || null,
    salesRowCount: rows.length,
    sourceOrderCount: sourceOrders.size,
    missing_count: missingMap.size,
    missing_products: Array.from(missingMap.values()),
    invalidSalesRows,
  },
}];`;

  const codeBuildSales = `const salesRows = $('取昨天有销售数据').all().map(item => item.json);
const data = [];
const invalidRows = [];

for (const row of salesRows) {
  const sourceSkuId = String(row.platform_skuid || '').trim();
  const sourceOrderCode = String(row.area_name || '').trim();

  if (!sourceSkuId || !sourceOrderCode || !row.warehouse_name) {
    invalidRows.push({
      platformSkuId: sourceSkuId,
      productName: row.product_name,
      sourceOrderCode,
      warehouseName: row.warehouse_name,
      reason: '缺少 sourceSkuId/sourceOrderCode/warehouseName',
    });
    continue;
  }

  data.push({
    tradeCreatedAt: \`\${row.sale_date} 00:00:00\`,
    customerCode: row.warehouse_name,
    shipToAttentionTo: row.warehouse_name,
    totalPayAmount: row.total_pay_amount,
    msrPrice: row.unit_price,
    skuName: row.product_name,
    requestQty: row.request_qty,
    artificialFacilityCode: row.warehouse_name,
    payPrice: row.unit_price,
    sourceOrderCode,
    wmsName: row.warehouse_name,
    sourceSkuId,
    skuCode: sourceSkuId,
    storeCode: row.warehouse_name,
  });
}

return [{
  json: {
    logType: 'SALES_PAYLOAD_READY',
    runAt: new Date().toISOString(),
    saleDate: salesRows[0]?.sale_date || null,
    sourceRowCount: salesRows.length,
    validRowCount: data.length,
    invalidRowCount: invalidRows.length,
    invalidRows,
    payload: { data },
  },
}];`;

  const codeSplitSales = `const maxItemsPerBatch = 350;
const output = [];

for (const inputItem of $input.all()) {
  const payload = inputItem.json.payload || inputItem.json;
  const data = payload.data || [];
  const orderGroups = new Map();

  for (const row of data) {
    const sourceOrderCode = String(row.sourceOrderCode || '').trim();
    if (!sourceOrderCode) throw new Error('销售数据存在空 sourceOrderCode，已停止拆批');
    if (!orderGroups.has(sourceOrderCode)) orderGroups.set(sourceOrderCode, []);
    orderGroups.get(sourceOrderCode).push(row);
  }

  let currentBatch = [];
  let currentOrderCodes = [];
  let batchNo = 1;

  function pushBatch() {
    if (currentBatch.length === 0) return;
    output.push({
      json: {
        logType: 'SALES_BATCH_READY',
        runAt: new Date().toISOString(),
        batchNo,
        sourceOrderCodes: [...currentOrderCodes],
        sourceOrderCount: currentOrderCodes.length,
        itemCount: currentBatch.length,
        payload: { data: currentBatch },
      },
    });
    batchNo += 1;
    currentBatch = [];
    currentOrderCodes = [];
  }

  for (const [sourceOrderCode, rows] of orderGroups.entries()) {
    if (currentBatch.length > 0 && currentBatch.length + rows.length > maxItemsPerBatch) pushBatch();
    currentBatch.push(...rows);
    currentOrderCodes.push(sourceOrderCode);
  }

  pushBatch();
}

return output;`;

  const codeBuildSku = `function getRaw(json) {
  return json.output?.[0]?.content?.[0]?.text ||
    json.output_text ||
    json.text ||
    json.message?.content ||
    json.choices?.[0]?.message?.content ||
    '';
}

function parseJson(raw) {
  if (typeof raw !== 'string') raw = JSON.stringify(raw);
  raw = raw.trim();
  const fence = String.fromCharCode(96).repeat(3);
  if (raw.toLowerCase().startsWith(fence + 'json')) raw = raw.slice(fence.length + 4);
  else if (raw.startsWith(fence)) raw = raw.slice(fence.length);
  if (raw.endsWith(fence)) raw = raw.slice(0, -fence.length);
  return JSON.parse(raw.trim());
}

const parsed = [];
const parseErrors = [];

for (const item of $input.all()) {
  try {
    parsed.push(parseJson(getRaw(item.json)));
  } catch (error) {
    parseErrors.push({ raw: getRaw(item.json), error: error.message });
  }
}

const skuDataMap = new Map();
const unmatched = [];

for (const item of parsed) {
  const ok = item.matched === true &&
    item.platformSkuId &&
    item.skuCode &&
    Number(item.confidence || 0) >= 80;

  if (!ok) {
    unmatched.push(item);
    continue;
  }

  const platformSkuId = String(item.platformSkuId).trim();
  if (!skuDataMap.has(platformSkuId)) {
    skuDataMap.set(platformSkuId, {
      platformSkuId,
      skuCode: String(item.skuCode).trim(),
      skuName: String(item.skuName || '').trim(),
      ratio: item.ratio ?? 1,
      version: item.version ?? 1,
    });
  }
}

const skuData = Array.from(skuDataMap.values());

return [{
  json: {
    logType: 'SKU_MATCH_RESULT',
    runAt: new Date().toISOString(),
    aiResultCount: parsed.length,
    matchedCount: skuData.length,
    unmatchedCount: unmatched.length,
    parseErrorCount: parseErrors.length,
    unmatched,
    parseErrors,
    payload: { skuData },
  },
}];`;

  const codeNoSku = `return [{
  json: {
    logType: 'SKU_UPLOAD_SKIPPED',
    runAt: new Date().toISOString(),
    reason: '昨天销售数据全部已有映射',
    success: true,
  },
}];`;

  const codeSkuUploadLog = `const request = $('组装SKU接口参数').first().json;
const response = $json;
const serialized = JSON.stringify(response);
const success = !(response.error || response.statusCode >= 400 || serialized.includes('AxiosError'));

return [{
  json: {
    logType: 'SKU_UPLOAD_RESULT',
    runAt: new Date().toISOString(),
    success,
    matchedCount: request.matchedCount,
    unmatchedCount: request.unmatchedCount,
    parseErrorCount: request.parseErrorCount,
    uploadedSkuIds: (request.payload?.skuData || []).map(x => x.platformSkuId),
    response,
  },
}];`;

  const codeSalesUploadLog = `const response = $json;
const serialized = JSON.stringify(response);
const success = !(response.error || response.statusCode >= 400 || serialized.includes('AxiosError'));
const batches = $('销售批次拆分').all();
const paired = $itemIndex < batches.length ? batches[$itemIndex].json : {};

return [{
  json: {
    logType: 'SALES_UPLOAD_RESULT',
    runAt: new Date().toISOString(),
    success,
    batchNo: paired.batchNo ?? $itemIndex + 1,
    itemCount: paired.itemCount ?? null,
    sourceOrderCount: paired.sourceOrderCount ?? null,
    sourceOrderCodes: paired.sourceOrderCodes ?? [],
    response,
  },
}];`;

  const codeRetry = `const logs = $('记录销售上传结果').all().map(item => item.json);
const batches = $('销售批次拆分').all().map(item => item.json);
const retryItems = [];

for (let i = 0; i < logs.length; i++) {
  const log = logs[i];
  if (log.success === true) continue;

  const batch = batches[i] || {};
  const data = batch.payload?.data || [];
  const groups = new Map();

  for (const row of data) {
    const sourceOrderCode = String(row.sourceOrderCode || '').trim();
    if (!groups.has(sourceOrderCode)) groups.set(sourceOrderCode, []);
    groups.get(sourceOrderCode).push(row);
  }

  for (const [sourceOrderCode, rows] of groups.entries()) {
    retryItems.push({
      json: {
        logType: 'SALES_RETRY_READY',
        runAt: new Date().toISOString(),
        parentBatchNo: batch.batchNo ?? i + 1,
        sourceOrderCode,
        itemCount: rows.length,
        firstError: log.response,
        payload: { data: rows },
      },
    });
  }
}

return [{
  json: {
    logType: 'RETRY_PLAN',
    runAt: new Date().toISOString(),
    retryCount: retryItems.length,
    retryItems,
  },
}];`;

  const codeSplitRetry = `const retryItems = $json.retryItems || [];
return retryItems.map(item => ({ json: item.json }));`;

  const codeRetryLog = `const response = $json;
const serialized = JSON.stringify(response);
const success = !(response.error || response.statusCode >= 400 || serialized.includes('AxiosError'));
const retries = $('拆分重传任务').all();
const paired = $itemIndex < retries.length ? retries[$itemIndex].json : {};

return [{
  json: {
    logType: 'SALES_RETRY_RESULT',
    runAt: new Date().toISOString(),
    success,
    parentBatchNo: paired.parentBatchNo,
    sourceOrderCode: paired.sourceOrderCode,
    itemCount: paired.itemCount,
    response,
  },
}];`;

  const codeRunSummary = `const source = $('统计数据与缺映射').first().json;
const salesLogs = $('记录销售上传结果').all().map(x => x.json);
let retryLogs = [];
try { retryLogs = $('记录重传结果').all().map(x => x.json); } catch {}
let skuLogs = [];
try { skuLogs.push(...$('记录无需上传SKU').all().map(x => x.json)); } catch {}
try { skuLogs.push(...$('记录SKU上传结果').all().map(x => x.json)); } catch {}

return [{
  json: {
    logType: 'RUN_SUMMARY',
    runAt: new Date().toISOString(),
    saleDate: source.saleDate,
    salesRowCount: source.salesRowCount,
    sourceOrderCount: source.sourceOrderCount,
    missingSkuCount: source.missing_count,
    invalidSalesRows: source.invalidSalesRows,
    skuUpload: skuLogs,
    salesBatchCount: salesLogs.length,
    salesSuccessCount: salesLogs.filter(x => x.success).length,
    salesFailedCount: salesLogs.filter(x => !x.success).length,
    retryCount: retryLogs.length,
    retrySuccessCount: retryLogs.filter(x => x.success).length,
    retryFailedCount: retryLogs.filter(x => !x.success).length,
    failedBatches: salesLogs.filter(x => !x.success),
    failedRetries: retryLogs.filter(x => !x.success),
  },
}];`;

  const makeCodeNode = (name, position, jsCode) => ({
    parameters: { jsCode },
    type: 'n8n-nodes-base.code',
    typeVersion: 2,
    position,
    id: uuid(),
    name,
  });

  const nodes = [];
  const cloneNode = (oldName, newName, position, changes = {}) => {
    const node = structuredClone(oldNodesByName[oldName]);
    node.id = uuid();
    node.name = newName;
    node.position = position;
    Object.assign(node, changes);
    nodes.push(node);
    return node;
  };

  cloneNode('Schedule Trigger', '每天8点执行', [-1500, 0]);
  cloneNode('取昨天有销售数据', '取昨天有销售数据', [-1260, 0]);
  nodes.push(makeCodeNode('统计数据与缺映射', [-1020, 0], codeStats));
  cloneNode('If', '是否无需新增SKU', [-780, 0]);

  nodes.push(makeCodeNode('记录无需上传SKU', [-520, -260], codeNoSku));
  const splitMissingNode = cloneNode('拆商品', '拆分缺映射商品', [-520, 260]);
  splitMissingNode.parameters.jsCode = splitMissingNode.parameters.jsCode.replace(
    "$('统计缺映射商品')",
    "$('统计数据与缺映射')",
  );
  cloneNode('Execute a SQL query1', '查询候选SKU', [-280, 260]);
  cloneNode('组装', '组装AI候选', [-40, 260]);
  cloneNode('use gpt', 'AI匹配SKU', [200, 260]);
  nodes.push(makeCodeNode('组装SKU接口参数', [440, 260], codeBuildSku));

  const ifUnmatched = structuredClone(oldNodesByName.If);
  ifUnmatched.id = uuid();
  ifUnmatched.name = '匹配结果是否完整';
  ifUnmatched.position = [680, 260];
  ifUnmatched.parameters.conditions.conditions[0].leftValue = '={{ Number($json.unmatchedCount) + Number($json.parseErrorCount) }}';
  ifUnmatched.parameters.conditions.conditions[0].rightValue = 1;
  nodes.push(ifUnmatched);

  cloneNode('HTTP Request2', '上传SKU映射', [920, 240], {
    parameters: {
      method: 'POST',
      url: ORDER_UPLOAD_URL,
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ $json.payload }}',
      options: { timeout: 600000 },
    },
    onError: 'continueRegularOutput',
  });
  nodes.push(makeCodeNode('记录SKU上传结果', [1160, 240], codeSkuUploadLog));

  const ifSkuUploadSuccess = structuredClone(oldNodesByName.If);
  ifSkuUploadSuccess.id = uuid();
  ifSkuUploadSuccess.name = 'SKU上传是否成功';
  ifSkuUploadSuccess.position = [1400, 240];
  ifSkuUploadSuccess.parameters.conditions.conditions[0].leftValue = '={{ $json.success ? 0 : 1 }}';
  ifSkuUploadSuccess.parameters.conditions.conditions[0].rightValue = 1;
  nodes.push(ifSkuUploadSuccess);
  cloneNode('Wait', 'SKU写入后等待', [1640, 180], {
    parameters: { amount: 10, unit: 'seconds', path: uuid() },
  });
  nodes.push(makeCodeNode('记录SKU上传失败并停止', [1640, 360], `return [{
  json: {
    ...$json,
    logType: 'SKU_UPLOAD_BLOCKED',
    message: 'SKU 映射接口上传失败，销售上传已停止',
  },
}];`));
  nodes.push(makeCodeNode('记录未匹配SKU并停止', [920, 440], `return [{
  json: {
    logType: 'SKU_MATCH_BLOCKED',
    runAt: new Date().toISOString(),
    success: false,
    unmatchedCount: $json.unmatchedCount,
    parseErrorCount: $json.parseErrorCount,
    unmatched: $json.unmatched,
    parseErrors: $json.parseErrors,
    message: '存在未匹配或解析失败 SKU，销售上传已停止',
  },
}];`));

  nodes.push(makeCodeNode('组装销售接口参数', [1880, 0], codeBuildSales));
  nodes.push(makeCodeNode('销售批次拆分', [2120, 0], codeSplitSales));
  nodes.push({
    parameters: { batchSize: 1, options: {} },
    type: 'n8n-nodes-base.splitInBatches',
    typeVersion: 3,
    position: [2360, 0],
    id: uuid(),
    name: '逐批上传销售',
  });
  cloneNode('Wait', '批次间等待', [2600, 160], {
    parameters: { amount: 3, unit: 'seconds', path: uuid() },
  });
  cloneNode('HTTP Request2', '上传销售数据', [2840, 160], {
    parameters: {
      method: 'POST',
      url: ORDER_UPLOAD_URL,
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ $json.payload }}',
      options: { timeout: 600000 },
    },
    onError: 'continueRegularOutput',
  });
  nodes.push(makeCodeNode('记录销售上传结果', [3080, 160], codeSalesUploadLog));
  nodes.push(makeCodeNode('提取失败来源', [2600, -120], codeRetry));

  const ifNoRetry = structuredClone(oldNodesByName.If);
  ifNoRetry.id = uuid();
  ifNoRetry.name = '是否没有失败来源';
  ifNoRetry.position = [2840, -120];
  ifNoRetry.parameters.conditions.conditions[0].leftValue = '={{ Number($json.retryCount) }}';
  ifNoRetry.parameters.conditions.conditions[0].rightValue = 1;
  nodes.push(ifNoRetry);
  nodes.push(makeCodeNode('拆分重传任务', [3080, -40], codeSplitRetry));
  nodes.push({
    parameters: { batchSize: 1, options: {} },
    type: 'n8n-nodes-base.splitInBatches',
    typeVersion: 3,
    position: [3320, -40],
    id: uuid(),
    name: '逐条重传失败来源',
  });
  cloneNode('Wait', '重传间等待', [3560, 120], {
    parameters: { amount: 3, unit: 'seconds', path: uuid() },
  });
  cloneNode('失败来源重传', '失败来源重传', [3800, 120], {
    parameters: {
      method: 'POST',
      url: ORDER_UPLOAD_URL,
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ $json.payload }}',
      options: { timeout: 600000 },
    },
    onError: 'continueRegularOutput',
  });
  nodes.push(makeCodeNode('记录重传结果', [4040, 120], codeRetryLog));
  nodes.push(makeCodeNode('运行汇总日志', [4280, -120], codeRunSummary));

  const connections = {};
  const connect = (source, target, output = 0) => {
    if (!connections[source]) connections[source] = { main: [] };
    while (connections[source].main.length <= output) connections[source].main.push([]);
    connections[source].main[output].push({ node: target, type: 'main', index: 0 });
  };

  connect('每天8点执行', '取昨天有销售数据');
  connect('取昨天有销售数据', '统计数据与缺映射');
  connect('统计数据与缺映射', '是否无需新增SKU');
  connect('是否无需新增SKU', '记录无需上传SKU', 0);
  connect('是否无需新增SKU', '拆分缺映射商品', 1);
  connect('记录无需上传SKU', '组装销售接口参数');
  connect('拆分缺映射商品', '查询候选SKU');
  connect('查询候选SKU', '组装AI候选');
  connect('组装AI候选', 'AI匹配SKU');
  connect('AI匹配SKU', '组装SKU接口参数');
  connect('组装SKU接口参数', '匹配结果是否完整');
  connect('匹配结果是否完整', '上传SKU映射', 0);
  connect('匹配结果是否完整', '记录未匹配SKU并停止', 1);
  connect('上传SKU映射', '记录SKU上传结果');
  connect('记录SKU上传结果', 'SKU上传是否成功');
  connect('SKU上传是否成功', 'SKU写入后等待', 0);
  connect('SKU上传是否成功', '记录SKU上传失败并停止', 1);
  connect('SKU写入后等待', '组装销售接口参数');
  connect('组装销售接口参数', '销售批次拆分');
  connect('销售批次拆分', '逐批上传销售');
  connect('逐批上传销售', '提取失败来源', 0);
  connect('逐批上传销售', '批次间等待', 1);
  connect('批次间等待', '上传销售数据');
  connect('上传销售数据', '记录销售上传结果');
  connect('记录销售上传结果', '逐批上传销售');
  connect('提取失败来源', '是否没有失败来源');
  connect('是否没有失败来源', '运行汇总日志', 0);
  connect('是否没有失败来源', '拆分重传任务', 1);
  connect('拆分重传任务', '逐条重传失败来源');
  connect('逐条重传失败来源', '运行汇总日志', 0);
  connect('逐条重传失败来源', '重传间等待', 1);
  connect('重传间等待', '失败来源重传');
  connect('失败来源重传', '记录重传结果');
  connect('记录重传结果', '逐条重传失败来源');

  return {
    ...currentPayload,
    name: '社团数据上传-双接口-详细日志',
    nodes,
    connections,
    active: false,
    autosaved: true,
  };
}

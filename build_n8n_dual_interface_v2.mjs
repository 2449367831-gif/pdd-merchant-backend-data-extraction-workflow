const SKU_UPLOAD_URL = process.env.SKU_UPLOAD_URL || 'http://localhost:10008/xh/api/st/importSkuMapping';
const SALES_UPLOAD_URL = process.env.SALES_UPLOAD_URL || 'http://localhost:10008/xh/api/st/importOrderData';

export function buildWorkflow(currentPayload) {
  const uuid = () => crypto.randomUUID();
  const nodesByName = Object.fromEntries(currentPayload.nodes.map((node) => [node.name, node]));

  const pickNode = (...names) => {
    for (const name of names) {
      if (nodesByName[name]) return nodesByName[name];
    }
    return null;
  };

  const requireNode = (...names) => {
    const node = pickNode(...names);
    if (!node) throw new Error(`缺少模板节点: ${names.join(' / ')}`);
    return node;
  };

  const nodes = [];

  const cloneNode = (templateNames, name, position, changes = {}) => {
    const template = requireNode(...templateNames);
    const node = structuredClone(template);
    node.id = uuid();
    node.name = name;
    node.position = position;
    Object.assign(node, changes);
    nodes.push(node);
    return node;
  };

  const makeCodeNode = (name, position, jsCode, changes = {}) => {
    const node = {
      parameters: { jsCode },
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position,
      id: uuid(),
      name,
      ...changes,
    };
    nodes.push(node);
    return node;
  };

  const makeLoopNode = (name, position) => {
    const node = {
      parameters: { batchSize: 1, options: {} },
      type: 'n8n-nodes-base.splitInBatches',
      typeVersion: 3,
      position,
      id: uuid(),
      name,
    };
    nodes.push(node);
    return node;
  };

  const makeWaitNode = (name, position, amount, unit = 'seconds') => {
    const node = {
      parameters: { amount, unit, path: uuid() },
      type: 'n8n-nodes-base.wait',
      typeVersion: 1.1,
      position,
      id: uuid(),
      name,
      webhookId: uuid(),
    };
    nodes.push(node);
    return node;
  };

  const makeSticky = (name, position, content, width, height, color = 5) => {
    nodes.push({
      parameters: { content, width, height, color },
      type: 'n8n-nodes-base.stickyNote',
      typeVersion: 1,
      position,
      id: uuid(),
      name,
    });
  };

  const codeStats = `const rows = $input.all().map(item => item.json);
const missingMap = new Map();
const sourceOrders = new Set();
const invalidRows = [];

for (const row of rows) {
  if (row.area_name) sourceOrders.add(String(row.area_name));

  const platformSkuId = String(row.platform_skuid || '').trim();
  const sourceOrderCode = String(row.area_name || '').trim();
  const warehouseName = String(row.warehouse_name || '').trim();

  if (!platformSkuId || !sourceOrderCode || !warehouseName) {
    invalidRows.push({
      platformSkuId,
      productName: row.product_name,
      sourceOrderCode,
      warehouseName,
    });
  }

  if (!row.is_mapped && platformSkuId && !missingMap.has(platformSkuId)) {
    missingMap.set(platformSkuId, {
      platform_skuid: platformSkuId,
      product_name: row.product_name,
    });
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
    invalidSalesRowCount: invalidRows.length,
    invalidSalesRows: invalidRows,
  },
}];`;

  const codeNoSku = `return [{
  json: {
    logType: 'SKU_UPLOAD_SKIPPED',
    runAt: new Date().toISOString(),
    success: true,
    reason: '昨天销售数据中的平台商品均已有映射，无需调用 SKU 接口',
  },
}];`;

  const codeSplitMissing = `const stat = $('统计数据与缺映射').first().json;
const missingProducts = stat.missing_products || [];

return missingProducts.map(item => ({
  json: {
    missingItem: {
      platformSkuId: String(item.platform_skuid || '').trim(),
      productName: item.product_name,
    },
  },
}));`;

  const codeGroupCandidates = `const rows = $input.all().map(item => item.json);
const groups = new Map();

for (const row of rows) {
  const platformSkuId = String(row.platform_skuid || row.platformSkuId || '').trim();
  const productName = row.product_name || row.productName || '';
  if (!platformSkuId) continue;

  if (!groups.has(platformSkuId)) {
    groups.set(platformSkuId, {
      missingItem: { platformSkuId, productName },
      masterSku: [],
    });
  }

  if (row.sku_code) {
    groups.get(platformSkuId).masterSku.push({
      skuName: row.sku_name,
      skuCode: row.sku_code,
      specificationsModels: row.specifications_models,
      nameScore: row.name_score,
    });
  }
}

return Array.from(groups.values()).map(group => ({ json: group }));`;

  const codeBuildSku = `function getRaw(json) {
  return json.output?.[0]?.content?.[0]?.text ||
    json.output_text ||
    json.output ||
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
  const matched = item.matched === true &&
    item.platformSkuId &&
    item.skuCode &&
    Number(item.confidence || 0) >= 80;

  if (!matched) {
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
    matchedPlatformSkuIds: skuData.map(item => item.platformSkuId),
    unmatched,
    parseErrors,
    payload: { skuData },
  },
}];`;

  const codeSkuEndpointPending = `throw new Error('SKU 映射接口 URL 尚未配置。请将本节点替换成 HTTP Request，Body 使用 {{ $json.payload }}，接口只传 skuData。');`;

  const codeSkuUploadLog = `const request = $('组装SKU接口参数').first().json;
const response = $json;
const serialized = JSON.stringify(response);
const success = !(response.error || Number(response.statusCode || 0) >= 400 || serialized.includes('AxiosError'));

return [{
  json: {
    logType: 'SKU_UPLOAD_RESULT',
    runAt: new Date().toISOString(),
    success,
    matchedCount: request.matchedCount,
    unmatchedCount: request.unmatchedCount,
    parseErrorCount: request.parseErrorCount,
    uploadedSkuIds: (request.payload?.skuData || []).map(item => item.platformSkuId),
    response,
  },
}];`;

  const codeSkuUploadBlocked = `return [{
  json: {
    ...$json,
    logType: 'SKU_UPLOAD_BLOCKED',
    runAt: new Date().toISOString(),
    success: false,
    message: 'SKU 映射上传失败，销售上传已停止',
  },
}];`;

  const codeSkuMatchBlocked = `return [{
  json: {
    logType: 'SKU_MATCH_BLOCKED',
    runAt: new Date().toISOString(),
    success: false,
    unmatchedCount: $json.unmatchedCount,
    parseErrorCount: $json.parseErrorCount,
    unmatched: $json.unmatched,
    parseErrors: $json.parseErrors,
    message: '存在未匹配或解析失败的 SKU，销售上传已停止',
  },
}];`;

  const codeBuildSales = `const salesRows = $('取昨天有销售数据').all().map(item => item.json);
const data = [];
const invalidRows = [];
const newlyMatchedSkuMap = new Map();

try {
  const skuData = $('组装SKU接口参数').first().json.payload?.skuData || [];
  for (const item of skuData) {
    newlyMatchedSkuMap.set(
      String(item.platformSkuId || '').trim(),
      String(item.skuCode || '').trim(),
    );
  }
} catch {}

for (const row of salesRows) {
  const platformSkuId = String(row.platform_skuid || '').trim();
  const sourceOrderCode = String(row.area_name || '').trim();
  const warehouseName = String(row.warehouse_name || '').trim();
  const skuCode = String(
    row.mapped_sku_code || newlyMatchedSkuMap.get(platformSkuId) || '',
  ).trim();
  const qty = Number(row.request_qty);
  const totalPayAmount = Number(row.total_pay_amount);

  if (
    !platformSkuId ||
    !sourceOrderCode ||
    !warehouseName ||
    !skuCode ||
    !Number.isFinite(qty) ||
    !Number.isFinite(totalPayAmount)
  ) {
    invalidRows.push({
      platformSkuId,
      productName: row.product_name,
      sourceOrderCode,
      warehouseName,
      skuCode,
      qty: row.request_qty,
      totalPayAmount: row.total_pay_amount,
      reason: '缺少订单/仓库/SKU，或数量金额不是有效数字',
    });
    continue;
  }

  data.push({
    sourceOrderCode,
    storeCode: warehouseName,
    skuCode,
    qty,
    totalPayAmount,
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

  const codeSplitSales = `const maxItemsPerBatch = 300;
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
    if (rows.length > maxItemsPerBatch) {
      throw new Error(\`来源订单 \${sourceOrderCode} 单独包含 \${rows.length} 条，超过单批上限 \${maxItemsPerBatch}\`);
    }

    if (currentBatch.length > 0 && currentBatch.length + rows.length > maxItemsPerBatch) {
      pushBatch();
    }

    currentBatch.push(...rows);
    currentOrderCodes.push(sourceOrderCode);
  }

  pushBatch();
}

return output;`;

  const codeSalesUploadLog = `const response = $json;
const serialized = JSON.stringify(response);
const success = !(response.error || Number(response.statusCode || 0) >= 400 || serialized.includes('AxiosError'));

let batch = {};
try { batch = $('批次间等待').item.json; } catch {}
try { if (!batch.batchNo) batch = $('逐批上传销售').item.json; } catch {}

return [{
  json: {
    logType: 'SALES_UPLOAD_RESULT',
    runAt: new Date().toISOString(),
    success,
    batchNo: batch.batchNo,
    itemCount: batch.itemCount,
    sourceOrderCount: batch.sourceOrderCount,
    sourceOrderCodes: batch.sourceOrderCodes || [],
    failedPayload: success ? null : batch.payload,
    response,
  },
}];`;

  const codeRetryPlan = `const logs = $('记录销售上传结果').all().map(item => item.json);
const retryItems = [];

for (const log of logs) {
  if (log.success === true) continue;

  const data = log.failedPayload?.data || [];
  const groups = new Map();

  for (const row of data) {
    const sourceOrderCode = String(row.sourceOrderCode || '').trim();
    if (!groups.has(sourceOrderCode)) groups.set(sourceOrderCode, []);
    groups.get(sourceOrderCode).push(row);
  }

  for (const [sourceOrderCode, rows] of groups.entries()) {
    retryItems.push({
      parentBatchNo: log.batchNo,
      sourceOrderCode,
      itemCount: rows.length,
      firstError: log.response,
      payload: { data: rows },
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
return retryItems.map(item => ({ json: item }));`;

  const codeRetryLog = `const response = $json;
const serialized = JSON.stringify(response);
const success = !(response.error || Number(response.statusCode || 0) >= 400 || serialized.includes('AxiosError'));

let retry = {};
try { retry = $('重传间等待').item.json; } catch {}
try { if (!retry.sourceOrderCode) retry = $('逐条重传失败来源').item.json; } catch {}

return [{
  json: {
    logType: 'SALES_RETRY_RESULT',
    runAt: new Date().toISOString(),
    success,
    parentBatchNo: retry.parentBatchNo,
    sourceOrderCode: retry.sourceOrderCode,
    itemCount: retry.itemCount,
    response,
  },
}];`;

  const codeRunSummary = `function readAll(name) {
  try { return $(name).all().map(item => item.json); } catch { return []; }
}

const source = $('统计数据与缺映射').first().json;
const skuLogs = [
  ...readAll('记录无需上传SKU'),
  ...readAll('记录SKU上传结果'),
];
const stopLogs = [
  ...readAll('记录未匹配SKU并停止'),
  ...readAll('记录SKU上传失败并停止'),
];
const salesLogs = readAll('记录销售上传结果');
const retryLogs = readAll('记录重传结果');

return [{
  json: {
    logType: 'RUN_SUMMARY',
    runAt: new Date().toISOString(),
    saleDate: source.saleDate,
    salesRowCount: source.salesRowCount,
    sourceOrderCount: source.sourceOrderCount,
    missingSkuCount: source.missing_count,
    invalidSalesRowCount: source.invalidSalesRowCount,
    stopped: stopLogs.length > 0,
    stopLogs,
    skuUpload: skuLogs,
    salesBatchCount: salesLogs.length,
    salesSuccessCount: salesLogs.filter(item => item.success).length,
    salesFailedCount: salesLogs.filter(item => !item.success).length,
    retryCount: retryLogs.length,
    retrySuccessCount: retryLogs.filter(item => item.success).length,
    retryFailedCount: retryLogs.filter(item => !item.success).length,
    failedBatches: salesLogs.filter(item => !item.success),
    failedRetries: retryLogs.filter(item => !item.success),
  },
}];`;

  const trigger = cloneNode(['每天8点执行', 'Schedule Trigger'], '每天8点执行', [-1600, 0]);
  const salesQuery = cloneNode(['取昨天有销售数据'], '取昨天有销售数据', [-1360, 0]);
  makeCodeNode('统计数据与缺映射', [-1120, 0], codeStats);

  const baseIf = requireNode('是否无需新增SKU', 'If');
  const ifNoMissing = structuredClone(baseIf);
  ifNoMissing.id = uuid();
  ifNoMissing.name = '是否无需新增SKU';
  ifNoMissing.position = [-880, 0];
  ifNoMissing.parameters.conditions.conditions[0].leftValue = '={{ Number($json.missing_count) }}';
  ifNoMissing.parameters.conditions.conditions[0].rightValue = 1;
  nodes.push(ifNoMissing);

  makeCodeNode('记录无需上传SKU', [-640, -260], codeNoSku);
  makeCodeNode('拆分缺映射商品', [-640, 260], codeSplitMissing);
  cloneNode(['查询候选SKU', 'Execute a SQL query1'], '查询候选SKU', [-400, 260]);
  makeCodeNode('组装AI候选', [-160, 260], codeGroupCandidates);
  cloneNode(['AI匹配SKU', 'use gpt'], 'AI匹配SKU', [80, 260]);
  makeCodeNode('组装SKU接口参数', [320, 260], codeBuildSku);

  const ifMatchComplete = structuredClone(baseIf);
  ifMatchComplete.id = uuid();
  ifMatchComplete.name = '匹配结果是否完整';
  ifMatchComplete.position = [560, 260];
  ifMatchComplete.parameters.conditions.conditions[0].leftValue = '={{ Number($json.unmatchedCount) + Number($json.parseErrorCount) }}';
  ifMatchComplete.parameters.conditions.conditions[0].rightValue = 1;
  nodes.push(ifMatchComplete);

  const configuredSkuHttp = pickNode('上传SKU映射');
  const skuUploadUrl = SKU_UPLOAD_URL;
  const skuHttpTemplate = configuredSkuHttp?.type === 'n8n-nodes-base.httpRequest'
    ? configuredSkuHttp
    : requireNode('上传销售数据', 'HTTP Request2');
  if (configuredSkuHttp?.type === 'n8n-nodes-base.httpRequest') {
    cloneNode(['上传SKU映射'], '上传SKU映射', [800, 200], {
      parameters: {
        ...structuredClone(configuredSkuHttp.parameters),
        method: 'POST',
        url: skuUploadUrl,
        sendBody: true,
        specifyBody: 'json',
        jsonBody: '={{ $json.payload }}',
        options: { ...(configuredSkuHttp.parameters.options || {}), timeout: 600000 },
      },
      onError: 'continueRegularOutput',
    });
  } else {
    cloneNode(['上传销售数据', 'HTTP Request2'], '上传SKU映射', [800, 200], {
      parameters: {
        ...structuredClone(skuHttpTemplate.parameters),
        method: 'POST',
        url: skuUploadUrl,
        sendBody: true,
        specifyBody: 'json',
        jsonBody: '={{ $json.payload }}',
        options: { ...(skuHttpTemplate.parameters.options || {}), timeout: 600000 },
      },
      onError: 'continueRegularOutput',
    });
  }
  const skuUploadNodeName = '上传SKU映射';

  makeCodeNode('记录SKU上传结果', [1040, 200], codeSkuUploadLog);

  const ifSkuSuccess = structuredClone(baseIf);
  ifSkuSuccess.id = uuid();
  ifSkuSuccess.name = 'SKU上传是否成功';
  ifSkuSuccess.position = [1280, 200];
  ifSkuSuccess.parameters.conditions.conditions[0].leftValue = '={{ $json.success ? 0 : 1 }}';
  ifSkuSuccess.parameters.conditions.conditions[0].rightValue = 1;
  nodes.push(ifSkuSuccess);

  makeWaitNode('SKU写入后等待10分钟', [1520, 120], 10, 'minutes');
  makeCodeNode('记录SKU上传失败并停止', [1520, 340], codeSkuUploadBlocked);
  makeCodeNode('记录未匹配SKU并停止', [800, 440], codeSkuMatchBlocked);

  makeCodeNode('组装销售接口参数', [1760, 0], codeBuildSales);
  makeCodeNode('销售批次拆分', [2000, 0], codeSplitSales);
  makeLoopNode('逐批上传销售', [2240, 0]);
  makeWaitNode('批次间等待', [2480, 160], 3);

  const salesHttpTemplate = requireNode('上传销售数据', 'HTTP Request2');
  const salesUrl = SALES_UPLOAD_URL;
  cloneNode(['上传销售数据', 'HTTP Request2'], '上传销售数据', [2720, 160], {
    parameters: {
      ...structuredClone(salesHttpTemplate.parameters),
      method: 'POST',
      url: salesUrl,
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ $json.payload }}',
      options: { ...(salesHttpTemplate.parameters.options || {}), timeout: 600000 },
    },
    onError: 'continueRegularOutput',
  });
  makeCodeNode('记录销售上传结果', [2960, 160], codeSalesUploadLog);
  makeCodeNode('提取失败来源', [2480, -140], codeRetryPlan);

  const ifNoRetry = structuredClone(baseIf);
  ifNoRetry.id = uuid();
  ifNoRetry.name = '是否没有失败来源';
  ifNoRetry.position = [2720, -140];
  ifNoRetry.parameters.conditions.conditions[0].leftValue = '={{ Number($json.retryCount) }}';
  ifNoRetry.parameters.conditions.conditions[0].rightValue = 1;
  nodes.push(ifNoRetry);

  makeCodeNode('拆分重传任务', [2960, -40], codeSplitRetry);
  makeLoopNode('逐条重传失败来源', [3200, -40]);
  makeWaitNode('重传间等待', [3440, 120], 3);
  cloneNode(['失败来源重传', '上传销售数据', 'HTTP Request2'], '失败来源重传', [3680, 120], {
    parameters: {
      ...structuredClone(salesHttpTemplate.parameters),
      method: 'POST',
      url: salesUrl,
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ $json.payload }}',
      options: { ...(salesHttpTemplate.parameters.options || {}), timeout: 600000 },
    },
    onError: 'continueRegularOutput',
  });
  makeCodeNode('记录重传结果', [3920, 120], codeRetryLog);
  makeCodeNode('运行汇总日志', [4160, -140], codeRunSummary);

  makeSticky(
    '接口配置说明',
    [520, -420],
    '## 双接口说明\n\n- SKU 接口地址由构建时环境变量 `SKU_UPLOAD_URL` 注入\n- 销售接口地址由构建时环境变量 `SALES_UPLOAD_URL` 注入\n- SKU 请求只发送 `{ "skuData": [...] }`\n- SKU 上传成功后等待，再上传销售数据\n- 销售请求只发送 `{ "data": [...] }`\n- 销售 `skuCode` 优先取 PG 已有映射；新商品取本次 AI 匹配结果\n- 默认地址仅用于本地占位，正式使用前必须配置目标环境',
    640,
    250,
    3,
  );
  makeSticky(
    '日志说明',
    [2240, -460],
    '## 检查日志\n\n- SOURCE_CHECK：源数据、订单数、缺映射数\n- SKU_MATCH_RESULT：AI 匹配、未匹配、解析错误\n- SALES_UPLOAD_RESULT：每批批次号、来源订单、响应\n- SALES_RETRY_RESULT：失败来源订单重传结果\n- RUN_SUMMARY：整次运行成功/失败汇总',
    720,
    270,
    5,
  );

  const connections = {};
  const connect = (source, target, output = 0) => {
    if (!connections[source]) connections[source] = { main: [] };
    while (connections[source].main.length <= output) connections[source].main.push([]);
    connections[source].main[output].push({ node: target, type: 'main', index: 0 });
  };

  connect(trigger.name, salesQuery.name);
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
  connect('匹配结果是否完整', skuUploadNodeName, 0);
  connect('匹配结果是否完整', '记录未匹配SKU并停止', 1);
  connect(skuUploadNodeName, '记录SKU上传结果');
  connect('记录SKU上传结果', 'SKU上传是否成功');
  connect('SKU上传是否成功', 'SKU写入后等待10分钟', 0);
  connect('SKU上传是否成功', '记录SKU上传失败并停止', 1);
  connect('SKU写入后等待10分钟', '组装销售接口参数');
  connect('记录SKU上传失败并停止', '运行汇总日志');
  connect('记录未匹配SKU并停止', '运行汇总日志');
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

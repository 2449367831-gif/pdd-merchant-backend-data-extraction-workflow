import { buildWorkflow } from './build_n8n_dual_interface_v2.mjs';

const mk = (name, type, parameters = {}) => ({
  parameters,
  type,
  typeVersion: 2,
  position: [0, 0],
  id: name,
  name,
});

const current = {
  name: 'test',
  active: false,
  connections: {},
  pinData: {},
  settings: {},
  tags: [],
  versionId: 'v',
  id: 'x',
  autosaved: true,
  nodes: [
    mk('Schedule Trigger', 'n8n-nodes-base.scheduleTrigger'),
    mk('取昨天有销售数据', 'n8n-nodes-base.postgres', { query: 'select 1' }),
    mk('If', 'n8n-nodes-base.if', {
      conditions: {
        conditions: [{
          leftValue: '',
          rightValue: 0,
          operator: { type: 'number', operation: 'lt' },
        }],
      },
    }),
    mk('Execute a SQL query1', 'n8n-nodes-base.postgres', { query: 'select 1' }),
    mk('use gpt', 'n8n-nodes-base.httpRequest'),
    mk('Wait', 'n8n-nodes-base.wait'),
    mk('HTTP Request2', 'n8n-nodes-base.httpRequest', {
      method: 'POST',
      url: 'http://localhost:10008/xh/api/st/importOrder',
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ $json.payload }}',
      options: {},
    }),
  ],
};

const built = buildWorkflow(current);
const names = new Set(built.nodes.map((node) => node.name));
const duplicateNames = built.nodes
  .map((node) => node.name)
  .filter((name, index, all) => all.indexOf(name) !== index);
const missingTargets = [];

for (const [source, connection] of Object.entries(built.connections)) {
  if (!names.has(source)) missingTargets.push(`source:${source}`);
  for (const output of connection.main || []) {
    for (const edge of output || []) {
      if (!names.has(edge.node)) missingTargets.push(`target:${edge.node}`);
    }
  }
}

const syntaxErrors = [];
for (const node of built.nodes.filter((node) => node.type === 'n8n-nodes-base.code')) {
  try {
    new Function(node.parameters.jsCode);
  } catch (error) {
    syntaxErrors.push({ node: node.name, error: error.message });
  }
}

const salesCode = built.nodes.find((node) => node.name === '组装销售接口参数').parameters.jsCode;
const skuUploadNode = built.nodes.find((node) => node.name === '上传SKU映射');
const salesUploadNode = built.nodes.find((node) => node.name === '上传销售数据');
const skuWaitNode = built.nodes.find((node) => node.name === 'SKU写入后等待10分钟');

console.log(JSON.stringify({
  nodeCount: built.nodes.length,
  connectionSources: Object.keys(built.connections).length,
  duplicateNames,
  missingTargets,
  syntaxErrors,
  salesFields: ['sourceOrderCode', 'storeCode', 'skuCode', 'qty', 'totalPayAmount']
    .every((field) => salesCode.includes(field)),
  skuUploadUrl: skuUploadNode?.parameters?.url,
  salesUploadUrl: salesUploadNode?.parameters?.url,
  skuWait: {
    amount: skuWaitNode?.parameters?.amount,
    unit: skuWaitNode?.parameters?.unit,
  },
  active: built.active,
}, null, 2));

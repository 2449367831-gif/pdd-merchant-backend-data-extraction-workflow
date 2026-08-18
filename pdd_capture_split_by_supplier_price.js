const ACCOUNT_NAME = $json.login_username;
const COOKIE_HEADER = $json.cookie_text || "";

const TARGET_URL = "https://mc.pinduoduo.com/ddmc-mms/order/management";
const PROFILE_DIR = `/home/node/.n8n/pdd-profiles/${encodeURIComponent(ACCOUNT_NAME)}`;

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36";

const PROVINCES = [
  "江西省",
  "陕西省",
  "重庆市",
  "安徽省",
  "四川省",
  "山东省",
  "广西",
  "粤东",
  "粤西",
  "山西省",
  "云南省",
  "江苏省",
  "湘北",
  "宁夏",
  "内蒙古"
];

const PROVINCE_ALIASES = {
  "江西省": [
    "江西省",
    "江西"
  ],
  "陕西省": [
    "陕西省",
    "陕西"
  ],
  "重庆市": [
    "重庆市",
    "重庆"
  ],
  "安徽省": [
    "安徽省",
    "安徽"
  ],
  "四川省": [
    "四川省",
    "四川"
  ],
  "山东省": [
    "山东省",
    "山东"
  ],
  "广西": [
    "广西",
    "广西壮族自治区"
  ],
  "粤东": [
    "粤东"
  ],
  "粤西": [
    "粤西"
  ],
  "山西省": [
    "山西省",
    "山西"
  ],
  "云南省": [
    "云南省",
    "云南"
  ],
  "江苏省": [
    "江苏省",
    "江苏"
  ],
  "湘北": [
    "湘北",
    "湖北省"
  ],
  "宁夏": [
    "宁夏",
    "宁夏回族自治区"
  ],
  "内蒙古": [
    "内蒙古",
    "内蒙古自治区"
  ]
};

const browserType = $browser.browserType();

const ctx = await browserType.launchPersistentContext(PROFILE_DIR, {
  headless: true,
  userAgent: UA,
  viewport: { width: 1440, height: 900 },
  locale: "zh-CN",
  timezoneId: "Asia/Shanghai"
});

await ctx.addInitScript(() => {
  Object.defineProperty(navigator, "webdriver", { get: () => undefined });
  window.chrome = { runtime: {} };
  Object.defineProperty(navigator, "languages", {
    get: () => ["zh-CN", "zh", "en"]
  });
  Object.defineProperty(navigator, "plugins", {
    get: () => [1, 2, 3, 4, 5]
  });
});

function parseCookieHeader(cookieHeader) {
  return cookieHeader
    .split(";")
    .map(s => s.trim())
    .filter(s => s.includes("="))
    .map(s => {
      const i = s.indexOf("=");
      return {
        name: s.slice(0, i),
        value: s.slice(i + 1),
        domain: ".pinduoduo.com",
        path: "/",
        secure: true,
        expires: Math.floor(Date.now() / 1000) + 30 * 24 * 3600
      };
    });
}

function fmtDate(ms) {
  try {
    let timestamp = Number(ms);

    if (timestamp < 1000000000000) {
      timestamp *= 1000;
    }

    const date = new Date(timestamp);
    const parts = new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);

    const year = parts.find(p => p.type === "year").value;
    const month = parts.find(p => p.type === "month").value;
    const day = parts.find(p => p.type === "day").value;

    return `${year}-${month}-${day}`;
  } catch (e) {
    return ms;
  }
}

function toFiniteNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function pickNumber(obj, keys) {
  if (!obj) return null;

  for (const key of keys) {
    const value = toFiniteNumber(obj[key]);
    if (value != null) return value;
  }

  return null;
}

function getSupplierPriceFen(row) {
  const specs = Array.isArray(row.specQuantityDetails) ? row.specQuantityDetails : [];

  for (const spec of specs) {
    const priceDetails = Array.isArray(spec.priceDetail) ? spec.priceDetail : [];

    for (const priceDetail of priceDetails) {
      if (priceDetail && priceDetail.supplierPrice != null) {
        const supplierPrice = Number(priceDetail.supplierPrice);
        return Number.isFinite(supplierPrice) ? supplierPrice : null;
      }
    }
  }

  for (const spec of specs) {
    const totalAmount = Number(spec && spec.totalAmount);
    const sellUnitTotal = Number(spec && spec.sellUnitTotal);

    if (Number.isFinite(totalAmount) && Number.isFinite(sellUnitTotal) && sellUnitTotal > 0) {
      return Math.round(totalAmount / sellUnitTotal);
    }
  }

  return null;
}

function getPriceDetailQty(priceDetail, spec, priceDetailCount, supplierPriceFen) {
  const directQty = pickNumber(priceDetail, [
    "sellUnitTotal",
    "sellUnitQuantity",
    "quantity",
    "qty",
    "num",
    "count",
    "productNum",
    "productQuantity",
    "totalCount",
    "orderNum"
  ]);

  if (directQty != null) return directQty;

  const detailAmount = pickNumber(priceDetail, [
    "totalAmount",
    "amount",
    "supplierTotalAmount",
    "totalSupplierAmount",
    "payAmount"
  ]);

  if (detailAmount != null && supplierPriceFen > 0) {
    return Math.round((detailAmount / supplierPriceFen) * 100) / 100;
  }

  if (priceDetailCount === 1) {
    return pickNumber(spec, ["sellUnitTotal", "quantity", "qty", "num", "count"]);
  }

  return null;
}

function expandBySupplierPrice(row) {
  const specs = Array.isArray(row.specQuantityDetails) ? row.specQuantityDetails : [];
  const priceMap = new Map();

  for (const spec of specs) {
    const priceDetails = Array.isArray(spec.priceDetail) ? spec.priceDetail : [];

    for (const priceDetail of priceDetails) {
      const supplierPriceFen = toFiniteNumber(priceDetail && priceDetail.supplierPrice);
      if (supplierPriceFen == null) continue;

      const qty = getPriceDetailQty(priceDetail, spec, priceDetails.length, supplierPriceFen);
      if (qty == null) continue;

      const key = String(supplierPriceFen);
      const old = priceMap.get(key) || {
        supplierPriceFen,
        supplierPriceYuan: fenToYuan(supplierPriceFen),
        sellUnitTotal: 0
      };

      old.sellUnitTotal += qty;
      priceMap.set(key, old);
    }
  }

  const expanded = Array.from(priceMap.values()).filter(item => item.sellUnitTotal > 0);

  if (expanded.length) return expanded;

  const supplierPriceFen = getSupplierPriceFen(row);
  const supplierPriceYuan = fenToYuan(supplierPriceFen);

  return [
    {
      supplierPriceFen,
      supplierPriceYuan,
      sellUnitTotal: Number(row.sellUnitTotal || 0)
    }
  ];
}

function fenToYuan(fen) {
  const value = Number(fen);
  if (!Number.isFinite(value)) return null;
  return Number((value / 100).toFixed(2));
}

function formatSupplierPriceText(fen) {
  const yuan = fenToYuan(fen);
  return yuan == null ? "" : `￥${yuan}`;
}

function makeNumericAreaName(sessionDate, warehouseId) {
  const saleDate = fmtDate(sessionDate);
  return `${String(saleDate).replace(/\D/g, "")}${warehouseId || ""}`;
}

if (!COOKIE_HEADER || !/PASS_ID=/.test(COOKIE_HEADER)) {
  await ctx.close();
  throw new Error(`账号 ${ACCOUNT_NAME} 没有有效 cookie_text，无法抓取`);
}

await ctx.addCookies(parseCookieHeader(COOKIE_HEADER));

const page = ctx.pages()[0] || await ctx.newPage();

async function isLoginPage() {
  const url = page.url();
  return /\/login/.test(url) || /mms-login/.test(url);
}

async function closeModals() {
  for (let i = 0; i < 10; i++) {
    const count = await page.locator('[data-testid="beast-core-modal"]').count();
    if (!count) return;

    const ok = await page
      .locator('[data-testid="beast-core-modal-icon-close"]')
      .first()
      .click({ timeout: 2500 })
      .then(() => true)
      .catch(() => false);

    if (!ok) return;
    await page.waitForTimeout(600);
  }
}

async function tap(sel, name) {
  for (let a = 0; a < 3; a++) {
    await closeModals();

    const ok = await page
      .locator(sel)
      .first()
      .click({ timeout: 7000 })
      .then(() => true)
      .catch(() => false);

    if (ok) return true;
    await page.waitForTimeout(600);
  }

  console.log("点击失败:", name);
  return false;
}

async function getCurrentAreaValue() {
  const inputs = await page
    .locator('input[data-testid="beast-core-select-htmlInput"]')
    .evaluateAll(nodes => nodes.map(n => n.value).filter(Boolean))
    .catch(() => []);

  const possibleValues = [
    ...PROVINCES,
    ...Object.values(PROVINCE_ALIASES).flat()
  ];

  for (const value of inputs) {
    if (possibleValues.includes(value)) return value;
  }

  return "";
}

async function openAreaSelect() {
  const currentValue = await getCurrentAreaValue();

  if (currentValue) {
    const opened = await tap(
      `input[data-testid="beast-core-select-htmlInput"][value="${currentValue}"]`,
      "销售区域下拉"
    );

    if (opened) return true;
  }

  const inputs = await page.locator('input[data-testid="beast-core-select-htmlInput"]').all();

  for (const input of inputs) {
    const value = await input.inputValue().catch(() => "");
    const isNotArea =
      value === "当日" ||
      value === "昨日" ||
      value === "10" ||
      value === "20" ||
      value === "50" ||
      value === "100";

    if (!isNotArea) {
      const ok = await input.click({ timeout: 5000 }).then(() => true).catch(() => false);
      if (ok) return true;
    }
  }

  return await tap('input[data-testid="beast-core-select-htmlInput"]', "销售区域下拉");
}

async function selectProvince(province) {
  await closeModals();

  const names = PROVINCE_ALIASES[province] || [province];
  const currentValue = await getCurrentAreaValue();

  if (names.includes(currentValue)) {
    console.log("当前已经是目标省份，直接查询:", province, "页面显示:", currentValue);
    return currentValue;
  }

  const opened = await openAreaSelect();
  if (!opened) throw new Error("无法打开销售区域下拉框");

  await page.waitForTimeout(900);

  for (const name of names) {
    const option = page.locator(`text="${name}"`).first();
    if (await option.count()) {
      await option.click({ timeout: 8000 });
      await page.waitForTimeout(1200);
      return name;
    }
  }

  throw new Error(`销售区域下拉里找不到：${province}`);
}

async function selectYesterday() {
  await closeModals();

  const currentValues = await page
    .locator('input[data-testid="beast-core-select-htmlInput"]')
    .evaluateAll(nodes => nodes.map(n => n.value).filter(Boolean))
    .catch(() => []);

  if (currentValues.includes("昨日")) return;

  let opened = false;

  for (const value of ["当日", "今日", "昨日"]) {
    const input = page.locator(`input[data-testid="beast-core-select-htmlInput"][value="${value}"]`);
    if (await input.count()) {
      opened = await input
        .first()
        .click({ timeout: 5000 })
        .then(() => true)
        .catch(() => false);

      if (opened) break;
    }
  }

  if (!opened) {
    const inputAfterLabel = page.locator(
      'xpath=//*[normalize-space()="销售日期"]/following::input[@data-testid="beast-core-select-htmlInput"][1]'
    );

    if (await inputAfterLabel.count()) {
      opened = await inputAfterLabel
        .first()
        .click({ timeout: 5000 })
        .then(() => true)
        .catch(() => false);
    }
  }

  if (!opened) {
    const visibleText = await page
      .locator("main")
      .innerText({ timeout: 3000 })
      .catch(() => "");

    if (visibleText.includes("昨日")) return;
  }

  if (!opened) throw new Error("无法打开日期下拉框");

  await page.waitForTimeout(900);
  const yesterday = page.locator('text="昨日"');
  if (!(await yesterday.count())) throw new Error("日期下拉里找不到：昨日");
  await yesterday.last().click({ timeout: 8000 });
  await page.waitForTimeout(800);
}

async function waitForPageQueryResult(timeout = 15000) {
  const res = await page
    .waitForResponse(response => response.url().includes("pageQueryDetail"), { timeout })
    .catch(() => null);

  if (!res) return null;

  try {
    const json = await res.json();
    return json && json.result ? json.result : null;
  } catch (e) {
    return null;
  }
}

async function clickQueryAndReadFirstPage() {
  const responsePromise = waitForPageQueryResult();
  await tap('button:has-text("查询")', "查询");
  const result = await responsePromise;
  await page.waitForTimeout(1200);
  return result;
}

async function setPageSize100AndReadPage() {
  await closeModals();

  const input10 = page.locator(
    'input[data-testid="beast-core-select-htmlInput"][value="10"]'
  );

  if (!(await input10.count())) return null;

  await input10.first().click({ timeout: 5000 });
  await page.waitForTimeout(1000);

  const responsePromise = waitForPageQueryResult();

  for (const cand of ["100 条/页", "100条/页", "100"]) {
    const item = page.locator(`text="${cand}"`);
    if (await item.count()) {
      const ok = await item
        .first()
        .click({ timeout: 4000 })
        .then(() => true)
        .catch(() => false);

      if (ok) break;
    }
  }

  const result = await responsePromise;
  await page.waitForTimeout(1500);
  return result;
}

async function collectNextPages(rows, total) {
  let guard = 0;

  while (rows.length < total && guard < 100) {
    guard++;

    let clicked = false;
    let result = null;

    await closeModals();

    for (const sel of [
      'li[title="下一页"]',
      '[aria-label="下一页"]',
      'button[aria-label="下一页"]',
      '[data-testid*="next"]'
    ]) {
      const next = page.locator(sel);
      if (await next.count()) {
        const responsePromise = waitForPageQueryResult();

        clicked = await next
          .last()
          .click({ timeout: 4000 })
          .then(() => true)
          .catch(() => false);

        if (clicked) result = await responsePromise;
        if (clicked) break;
      }
    }

    if (!clicked || !result) break;

    const list = result.resultList || [];
    if (!list.length) break;

    rows.push(...list);
    total = result.total || total;

    console.log("翻页累计行数:", rows.length, "总数:", total);
    await page.waitForTimeout(1200);
  }

  return { rows, total };
}

try {
  await page.goto(TARGET_URL, {
    waitUntil: "domcontentloaded",
    timeout: 30000
  });

  await page.waitForTimeout(5500);

  if (await isLoginPage()) {
    throw new Error(`账号 ${ACCOUNT_NAME} Cookie 仍然失效，请先走自动登录获取 Cookie 分支。URL: ${page.url()}`);
  }

  await closeModals();
  await selectYesterday();

  const allRows = [];
  const failedProvinces = [];

  for (const province of PROVINCES) {
    console.log("开始抓取省份:", province);

    try {
      const selectedName = await selectProvince(province);

      const firstResult = await clickQueryAndReadFirstPage();
      const pageSizeResult = await setPageSize100AndReadPage();
      const effectiveResult = pageSizeResult || firstResult;

      if (!effectiveResult) {
        throw new Error("没有等到 pageQueryDetail 接口返回");
      }

      let total = effectiveResult.total || 0;
      let rows = [...(effectiveResult.resultList || [])];

      const collected = await collectNextPages(rows, total);
      rows = collected.rows;
      total = collected.total;

      allRows.push(
        ...rows.flatMap(r => {
          const saleDate = fmtDate(r.sessionDate);
          const priceRows = expandBySupplierPrice(r);

          return priceRows.map(priceRow => ({
            account_name: ACCOUNT_NAME,
            request_province: province,
            page_province: selectedName,
            product_name: r.productName,
            product_id: r.productId,
            area_name: makeNumericAreaName(r.sessionDate, r.warehouseId),
            warehouse_name: r.warehouseName,
            sale_date: saleDate,
            sell_unit_name: r.sellUnitName,
            sell_unit_total: priceRow.sellUnitTotal,
            warehouse_stock: r.total,
            supplier_price_fen: priceRow.supplierPriceFen,
            supplier_price_yuan: priceRow.supplierPriceYuan,
            supplier_price_text: priceRow.supplierPriceYuan == null ? "" : `?${priceRow.supplierPriceYuan}`,
            raw_total: total,
            fetched_rows: rows.length,
            error_message: "",
            raw_data: priceRow.supplierPriceYuan
          }));
        })
      );

      console.log("完成省份:", province, "行数:", rows.length, "总数:", total);
    } catch (e) {
      failedProvinces.push({
        请求省份: province,
        错误: e && e.message ? e.message : String(e)
      });

      console.log("省份抓取失败:", province, e && e.message ? e.message : e);
    }

    await page.waitForTimeout(1200);
  }

  if (failedProvinces.length) {
    console.log("以下省份无数据、无权限或抓取失败，已从输出结果中跳过:", failedProvinces);
  }

  return allRows.map(row => ({ json: row }));
} finally {
  await ctx.close().catch(() => {});
}

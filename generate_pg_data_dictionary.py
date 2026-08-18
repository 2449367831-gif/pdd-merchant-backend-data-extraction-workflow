import csv
import json
import re
from collections import defaultdict
from pathlib import Path


BASE = Path(__file__).resolve().parent
META_PATH = BASE / "pg_data_dictionary_metadata.json"
MD_PATH = BASE / "scrape_data_database_dictionary.md"
CSV_PATH = BASE / "scrape_data_field_catalog.csv"
XLSX_PATH = BASE / "scrape_data_database_dictionary.xlsx"
DOCX_PATH = BASE / "scrape_data_database_dictionary.docx"


TABLE_DESC = {
    ("pdd", "area_fetch_summary"): "区域抓取汇总表。按抓取批次、账号、区域记录抓取结果、分页数量和错误信息。",
    ("pdd", "fetch_runs"): "抓取批次表。记录一次拼多多抓取任务的账号、目标日期、开始结束时间、数量汇总、失败区域和执行状态。",
    ("pdd", "order_management_detail"): "订单管理明细宽表。保存拼多多订单管理页面解析后的账号、区域、仓库、商品、销量、商家报价、库存、计划和原始 JSON。",
    ("pdd", "order_management_raw"): "订单管理原始数据表。保存接口原始行和基础定位字段，用于追溯解析问题。",
    ("public", "master_sku"): "主 SKU 基础资料表。用于平台商品与中台 SKU 的名称、规格、分组和属性匹配。",
    ("public", "pdd_accounts"): "拼多多账号登录配置表。保存登录账号、密码、手机号、Cookie、启用状态和备注。",
    ("public", "pdd_sales_data"): "拼多多多多买菜销售抓取明细表。按账号、销售日期、来源订单/销售区域、仓库、商品、销售单位和商家报价保存销售明细。",
    ("public", "pdd_session_pings"): "拼多多会话探活表。记录账号 Cookie/会话是否可用及检查时间。",
    ("public", "scm_sales_order_platform_sku_mapping"): "平台 SKU 与中台 SKU 映射表。上传销售订单时用于把平台商品 ID 映射到 SCM/WMS SKU 编码。",
}


FIELD_DESC = {
    "id": "主键 ID 或内部唯一标识。",
    "run_id": "抓取批次号，用于关联同一次抓取任务下的明细、原始数据和汇总。",
    "record_type": "记录类型。",
    "data_name": "数据名称或接口数据块名称。",
    "dedup_key": "去重键，用于避免同一业务行重复入库。",
    "account_name": "账号名称或店铺名称。",
    "login_username": "拼多多登录账号。",
    "login_password": "拼多多登录密码。",
    "bind_phone": "账号绑定手机号。",
    "cookie_text": "账号 Cookie 文本，用于自动抓取登录态。",
    "enabled": "账号是否启用。",
    "remark": "备注。",
    "mall_id": "拼多多店铺 ID。",
    "mall_name": "拼多多店铺名称。",
    "mms_mall_id": "MMS 店铺 ID。",
    "mms_mall_name": "MMS 店铺名称。",
    "fetch_mode": "抓取模式。",
    "target_sale_date": "目标销售日期。",
    "fetch_start_time": "抓取开始时间。",
    "fetch_end_time": "抓取结束时间。",
    "fetch_time": "数据抓取时间。",
    "status": "状态。",
    "area_count": "区域数量。",
    "warehouse_count": "仓库数量。",
    "failed_area_count": "抓取失败区域数量。",
    "failed_areas": "抓取失败区域列表 JSON。",
    "failed_areas_json": "抓取失败区域列表 JSON。",
    "empty_warehouse_areas": "无仓库或空仓区域列表 JSON。",
    "empty_warehouse_areas_json": "无仓库或空仓区域列表 JSON。",
    "area_summaries": "区域抓取汇总 JSON。",
    "area_summaries_json": "区域抓取汇总 JSON。",
    "strict_no_loss": "是否启用严格无丢数校验。",
    "error_message": "错误信息。",
    "created_at": "创建时间。",
    "updated_at": "更新时间。",
    "inserted_at": "入库时间。",
    "checked_at": "会话探活检查时间。",
    "alive": "会话是否可用。",
    "current_url": "检查时当前页面 URL。",
    "summary": "汇总信息 JSON。",
    "sale_date": "销售日期。",
    "session_timestamp": "会话或场次时间戳。",
    "request_area_id": "请求参数中的区域 ID。",
    "request_area_name": "请求参数中的区域名称。",
    "request_province": "请求抓取的省份或区域。",
    "page_province": "接口实际返回的省份或区域。",
    "area_id": "销售区域 ID。",
    "area_name": "销售区域名称；在上传流程中也用作来源订单号。",
    "warehouse_id": "仓库 ID。",
    "warehouse_name": "仓库名称。",
    "warehouse_type": "仓库类型。",
    "warehouse_address": "仓库地址。",
    "warehouse_group_id": "仓库组 ID。",
    "warehouse_group_name": "仓库组名称。",
    "warehouse_gray_enabled": "仓库灰度开关。",
    "product_id": "平台商品 ID。",
    "platform_skuId": "平台商品 SKU ID。",
    "warehouse_product_id": "仓库商品 ID。",
    "product_name": "平台商品名称。",
    "product_thumb_url": "商品缩略图 URL。",
    "product_sale_status": "商品销售状态。",
    "is_product": "是否商品行。",
    "has_multi_schedule": "是否存在多排期。",
    "parallel_goods_ids_json": "平行商品 ID 列表 JSON。",
    "sell_unit_name": "销售单位名称。",
    "total": "平台返回总量。",
    "sell_unit_total": "按销售单位统计的销量或数量。",
    "wg_sales_total": "网格销量总量。",
    "wg_sell_unit_total": "网格销售单位销量。",
    "supplier_price_fen": "商家报价，单位分。",
    "supplier_price_yuan": "商家报价，单位元。",
    "supplier_price_text": "商家报价文本。",
    "spec_total": "规格维度总量。",
    "spec_sell_unit_count": "规格销售单位数量。",
    "spec_sell_unit_total": "规格销售单位总量。",
    "spec_total_amount_fen": "规格总金额，单位分。",
    "spec_quantity": "规格数量。",
    "spec_sell_unit_quantity": "规格销售单位数量。",
    "price_today_total": "今日报价维度总量。",
    "price_replenish_total": "补货报价维度总量。",
    "price_today_sell_unit_total": "今日报价销售单位总量。",
    "price_replenish_sell_unit_total": "补货报价销售单位总量。",
    "price_last_update_time": "报价上次更新时间。",
    "price_next_update_time": "报价下次更新时间。",
    "price_stat_id": "报价统计 ID。",
    "quantity": "数量。",
    "sell_unit_quantity": "销售单位数量。",
    "inbound_total": "入库总量。",
    "purchasing_inbound_total": "采购入库总量。",
    "warehouse_stock": "仓库库存。",
    "warehouse_distributable_inventory": "仓库可分配库存。",
    "warehouse_distributable_inventory_allot_on_way": "仓库可分配库存，含调拨在途。",
    "warehouse_total_quantity": "仓库总库存数量。",
    "center_salable_inventory": "中心可售库存。",
    "center_salable_inventory_allot_on_way": "中心可售库存，含调拨在途。",
    "share_distributable_inventory": "共享可分配库存。",
    "share_related_inventory": "共享相关库存。",
    "process_distributable_inventory": "加工可分配库存。",
    "process_related_inventory": "加工相关库存。",
    "total_other_warehouse_distributable_inventory": "其他仓库可分配库存合计。",
    "total_other_warehouse_inventory": "其他仓库库存合计。",
    "plan_sales": "计划销量。",
    "wg_plan_sales": "网格计划销量。",
    "short_goods_quantity": "缺货数量。",
    "latest_plan_send_time": "最新计划发送时间。",
    "stock_synced": "库存是否已同步标识。",
    "update_now_time": "当前更新时间。",
    "update_last_time": "上次更新时间。",
    "update_next_time": "下次更新时间。",
    "auto_update_time": "自动更新时间。",
    "session_end": "会话或场次是否结束。",
    "order_fixed_status": "订单固定状态。",
    "has_code_69": "是否存在 69 码标识。",
    "has_printed_label": "是否已打印标签。",
    "full_commission_and_forbid_appointment": "是否全佣且禁止预约。",
    "unite_commission_type": "统一佣金类型。",
    "pick_more_goods_quantity": "多拣货数量。",
    "raw_total": "接口返回总条数。",
    "fetched_rows": "实际抓取行数。",
    "output_rows": "输出行数。",
    "page_no": "页码。",
    "page_size": "每页大小。",
    "page_count": "页数。",
    "warehouse_ids_json": "请求或返回仓库 ID 列表 JSON。",
    "warehouse_list_json": "仓库列表 JSON。",
    "show_sell_plan": "是否显示销售计划。",
    "show_inventory_detail": "是否显示库存明细。",
    "show_merge_inventory_distribute": "是否显示合并库存分配。",
    "show_fold_price": "是否显示折叠报价。",
    "show_wg_data": "是否显示网格数据。",
    "predict_short_goods_toast": "预计缺货提示文本。",
    "hide_supplier_price_relate_data": "是否隐藏商家报价相关数据。",
    "result_update_time_json": "接口结果更新时间 JSON。",
    "result_error_msg_list_json": "接口结果错误信息列表 JSON。",
    "named_data": "命名数据 JSON。",
    "named_data_json": "命名数据 JSON。",
    "raw_data": "原始数据 JSON；在销售明细表中当前保存商家报价。",
    "raw_data_json": "原始数据 JSON。",
    "full_row": "接口返回完整原始行 JSON。",
    "quantity_manage_info_json": "数量管理信息 JSON。",
    "spec_quantity_details_json": "规格数量明细 JSON。",
    "sales_plan_json": "销售计划 JSON。",
    "punish_plan_detail_list_json": "处罚或计划明细 JSON。",
    "account_info_json": "账号信息 JSON。",
    "raw_extra": "额外原始扩展数据 JSON。",
    "sku_code": "中台 SKU 编码。",
    "sku_name": "SKU 名称。",
    "sku_short_name": "SKU 短名称。",
    "english_name": "英文名称。",
    "cargo_owner_id": "货主 ID。",
    "imge_url": "图片 URL。",
    "brand_code": "品牌编码。",
    "bar_code": "条形码。",
    "use_status": "使用状态。",
    "oldnumber": "旧编码。",
    "description": "描述。",
    "grammage": "克重。",
    "sku_class": "SKU 类别。",
    "product_channel": "产品渠道。",
    "unit": "单位。",
    "tax_rate": "税率。",
    "specifications_models": "规格型号。",
    "farmproducts": "是否农产品标识。",
    "bom_type": "BOM 或组套类型。",
    "isbatch": "是否启用批次。",
    "isenablematerialversion": "是否启用物料版本。",
    "isversionaffectinv": "版本是否影响库存。",
    "isversionaffectplan": "版本是否影响计划。",
    "weightunit_number": "重量单位编码。",
    "gross_weight": "毛重。",
    "net_weight": "净重。",
    "lengthunit_number": "长度单位编码。",
    "longs": "长。",
    "wide": "宽。",
    "high": "高。",
    "volumnunit_number": "体积单位编码。",
    "volume": "体积。",
    "createorg_number": "创建组织编码。",
    "materialtype": "物料类型。",
    "materialattr": "物料属性。",
    "group_number": "物料分组编码。",
    "controlpur": "是否采购管控。",
    "controlsale": "是否销售管控。",
    "controlinv": "是否库存管控。",
    "enableself": "是否自制。",
    "enableoutsource": "是否委外。",
    "controlplan": "是否计划管控。",
    "controlinspect": "是否检验管控。",
    "enableasset": "是否资产。",
    "enablebom": "是否启用 BOM。",
    "enablevmi": "是否启用 VMI。",
    "enableconsign": "是否寄售。",
    "enableqtyctrl": "是否启用数量控制。",
    "procurement_cycle": "采购周期。",
    "purchaseunit_number": "采购单位编码。",
    "pack_type": "包装类型。",
    "arrival_cycle": "到货周期。",
    "item_no": "项目号。",
    "long_desc": "长描述。",
    "spu_code": "SPU 编码。",
    "daysBeforeExpire": "保质期预警前天数。",
    "daysToExpire": "到期天数。",
    "receipt_warning_days": "收货预警天数。",
    "blackout_days": "禁用或黑名单天数。",
    "due_date": "到期或期限天数。",
    "bacteria_inspection_days": "菌检天数。",
    "control_inventory": "库存控制方式。",
    "warmLayer": "温层。",
    "version": "版本号。",
    "created_by": "创建人。",
    "created_date": "创建时间。",
    "updated_by": "更新人。",
    "updated_date": "更新时间。",
    "attribute1": "扩展属性 1。",
    "attribute2": "扩展属性 2。",
    "attribute3": "扩展属性 3。",
    "attribute4": "扩展属性 4。",
    "attribute5": "扩展属性 5。",
    "sku_cycle_status": "SKU 生命周期状态。",
    "sku_sale_status": "SKU 销售状态。",
    "sku_launch_date": "SKU 上市日期。",
    "sku_delisting_date": "SKU 下市日期。",
    "finished_product_channel": "成品渠道。",
    "sku_group": "SKU 分组。",
    "raw_material_storage_type": "原料存储类型。",
    "raw_material_brand": "原料品牌。",
    "finished_product_category": "成品品类。",
    "iscontrolqty": "是否控制数量。",
    "receiverateup": "收货上浮比例。",
    "second_class_plan": "二级分类计划。",
    "size": "规格或尺寸。",
    "replace_code": "替代编码。",
    "batch_no": "批次号。",
    "ratio": "转换比例或组套比例。",
}


CONTEXT_FIELD_DESC = {
    ("public", "scm_sales_order_platform_sku_mapping", "id"): "映射表主键 ID，当前无数据库默认值，需要由外部生成或接口传入。",
    ("public", "scm_sales_order_platform_sku_mapping", "ratio"): "平台 SKU 与中台 SKU 的换算比例，当前上传流程默认 1。",
    ("public", "scm_sales_order_platform_sku_mapping", "version"): "映射记录版本号。",
    ("public", "pdd_sales_data", "raw_data"): "商家报价原始值，当前用于计算单价和上传金额。",
    ("public", "pdd_sales_data", "area_name"): "销售区域/来源订单号，上传接口中作为 sourceOrderCode。",
}


def md_escape(value):
    if value is None:
        return ""
    return str(value).replace("|", "\\|").replace("\n", "<br>")


def description_for(column):
    key = (column["schema_name"], column["table_name"], column["column_name"])
    if column.get("column_comment"):
        return column["column_comment"]
    if key in CONTEXT_FIELD_DESC:
        return CONTEXT_FIELD_DESC[key]
    name = column["column_name"]
    if name in FIELD_DESC:
        return FIELD_DESC[name]
    if name.endswith("_json"):
        return "JSON 格式扩展字段，保存接口返回或解析后的结构化信息。"
    if name.endswith("_id"):
        return "业务 ID 字段。"
    if name.endswith("_name"):
        return "业务名称字段。"
    if name.endswith("_time"):
        return "时间字段。"
    if name.endswith("_date"):
        return "日期或时间字段。"
    if name.startswith(("is", "has", "enable", "show", "control")):
        return "布尔或状态标识字段。"
    return "暂无数据库注释，按字段名保留。"


def build_catalog(meta):
    tables = meta["tables"]
    columns = meta["columns"]
    constraints = meta["constraints"]
    indexes = meta["indexes"]

    cols_by_table = defaultdict(list)
    for column in columns:
        cols_by_table[(column["schema_name"], column["table_name"])].append(column)

    cons_by_table = defaultdict(list)
    pk_cols = defaultdict(set)
    unique_cols = defaultdict(set)
    for con in constraints:
        key = (con["schema_name"], con["table_name"])
        cons_by_table[key].append(con)
        arr = [x.strip() for x in (con.get("columns") or "").split(",") if x.strip()]
        if con["constraint_type"] == "PRIMARY KEY":
            pk_cols[key].update(arr)
        if con["constraint_type"] == "UNIQUE":
            unique_cols[key].update(arr)

    idx_by_table = defaultdict(list)
    indexed_cols = defaultdict(set)
    for idx in indexes:
        key = (idx["schema_name"], idx["table_name"])
        idx_by_table[key].append(idx)
        index_def = idx["index_definition"]
        for column in cols_by_table[key]:
            col = column["column_name"]
            if re.search(r"\b" + re.escape(col) + r"\b", index_def):
                indexed_cols[key].add(col)

    table_map = {(t["schema_name"], t["table_name"]): t for t in tables}
    catalog_rows = []
    for table in tables:
        key = (table["schema_name"], table["table_name"])
        table_desc = table.get("table_comment") or TABLE_DESC.get(key, "")
        for column in cols_by_table[key]:
            col = column["column_name"]
            tags = []
            if col in pk_cols[key]:
                tags.append("PK")
            if col in unique_cols[key]:
                tags.append("UNIQUE")
            if col in indexed_cols[key]:
                tags.append("IDX")
            catalog_rows.append(
                {
                    "schema_name": column["schema_name"],
                    "table_name": column["table_name"],
                    "table_comment": table_desc,
                    "row_count": table.get("row_count"),
                    "ordinal_position": column["ordinal_position"],
                    "column_name": col,
                    "formatted_type": column["formatted_type"],
                    "is_nullable": column["is_nullable"],
                    "column_default": column.get("column_default") or "",
                    "key_constraint": ",".join(tags),
                    "column_comment": column.get("column_comment") or "",
                    "field_description": description_for(column),
                }
            )

    return {
        "tables": tables,
        "columns_by_table": cols_by_table,
        "constraints_by_table": cons_by_table,
        "indexes_by_table": idx_by_table,
        "pk_cols": pk_cols,
        "unique_cols": unique_cols,
        "indexed_cols": indexed_cols,
        "table_map": table_map,
        "catalog_rows": catalog_rows,
    }


def write_markdown(meta, catalog):
    lines = []
    lines.append("# scrape_data 数据库说明文档")
    lines.append("")
    lines.append(f"- 生成时间：{meta['generated_at']}")
    lines.append("- 数据库：`scrape_data`")
    lines.append(f"- 表数量：{len(meta['tables'])}")
    lines.append(f"- 字段数量：{len(meta['columns'])}")
    lines.append("- 说明来源：数据库元数据、表/字段注释、字段名和当前业务流程推断。")
    lines.append("")
    lines.append("## 表清单")
    lines.append("")
    lines.append("| Schema | 表名 | 行数 | 表说明 |")
    lines.append("|---|---|---:|---|")
    for table in catalog["tables"]:
        key = (table["schema_name"], table["table_name"])
        table_desc = table.get("table_comment") or TABLE_DESC.get(key, "")
        lines.append(
            f"| `{table['schema_name']}` | `{table['table_name']}` | {table.get('row_count', '')} | {md_escape(table_desc)} |"
        )
    lines.append("")

    for table in catalog["tables"]:
        key = (table["schema_name"], table["table_name"])
        full_name = f"{table['schema_name']}.{table['table_name']}"
        table_desc = table.get("table_comment") or TABLE_DESC.get(key, "")
        lines.append(f"## {full_name}")
        lines.append("")
        lines.append(f"- 表说明：{table_desc or '暂无表注释。'}")
        lines.append(f"- 当前行数：{table.get('row_count', '')}")
        lines.append("")

        cons = catalog["constraints_by_table"][key]
        if cons:
            lines.append("### 约束")
            lines.append("")
            lines.append("| 类型 | 名称 | 字段 | 引用表 | 引用字段 |")
            lines.append("|---|---|---|---|---|")
            for con in cons:
                ref_table = ""
                if con.get("foreign_table_schema") and con.get("foreign_table_name"):
                    ref_table = f"{con['foreign_table_schema']}.{con['foreign_table_name']}"
                lines.append(
                    f"| {con['constraint_type']} | `{con['constraint_name']}` | {md_escape(con.get('columns'))} | {md_escape(ref_table)} | {md_escape(con.get('foreign_columns'))} |"
                )
            lines.append("")

        indexes = catalog["indexes_by_table"][key]
        if indexes:
            lines.append("### 索引")
            lines.append("")
            lines.append("| 索引名 | 定义 |")
            lines.append("|---|---|")
            for idx in indexes:
                lines.append(f"| `{idx['index_name']}` | `{md_escape(idx['index_definition'])}` |")
            lines.append("")

        lines.append("### 字段说明")
        lines.append("")
        lines.append("| 序号 | 字段名 | 类型 | 必填 | 默认值 | 键/索引 | 字段说明 |")
        lines.append("|---:|---|---|---|---|---|---|")
        for column in catalog["columns_by_table"][key]:
            col = column["column_name"]
            tags = []
            if col in catalog["pk_cols"][key]:
                tags.append("PK")
            if col in catalog["unique_cols"][key]:
                tags.append("UNIQUE")
            if col in catalog["indexed_cols"][key]:
                tags.append("IDX")
            lines.append(
                f"| {column['ordinal_position']} | `{col}` | `{column['formatted_type']}` | {'否' if column['is_nullable'] == 'YES' else '是'} | `{md_escape(column.get('column_default'))}` | {', '.join(tags)} | {md_escape(description_for(column))} |"
            )
        lines.append("")

    MD_PATH.write_text("\n".join(lines), encoding="utf-8")


def write_csv(catalog):
    fieldnames = [
        "schema_name",
        "table_name",
        "table_comment",
        "row_count",
        "ordinal_position",
        "column_name",
        "formatted_type",
        "is_nullable",
        "column_default",
        "key_constraint",
        "column_comment",
        "field_description",
    ]
    with CSV_PATH.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(catalog["catalog_rows"])


def write_excel(catalog):
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Font, Alignment, PatternFill
        from openpyxl.utils import get_column_letter
    except Exception:
        return False

    wb = Workbook()
    ws = wb.active
    ws.title = "表清单"
    headers = ["schema", "表名", "行数", "表说明"]
    ws.append(headers)
    for table in catalog["tables"]:
        key = (table["schema_name"], table["table_name"])
        ws.append([
            table["schema_name"],
            table["table_name"],
            table.get("row_count", ""),
            table.get("table_comment") or TABLE_DESC.get(key, ""),
        ])

    ws2 = wb.create_sheet("字段清单")
    headers2 = [
        "schema",
        "表名",
        "表说明",
        "行数",
        "序号",
        "字段名",
        "类型",
        "是否可空",
        "默认值",
        "键/索引",
        "数据库注释",
        "字段说明",
    ]
    ws2.append(headers2)
    for row in catalog["catalog_rows"]:
        ws2.append([
            row["schema_name"],
            row["table_name"],
            row["table_comment"],
            row["row_count"],
            row["ordinal_position"],
            row["column_name"],
            row["formatted_type"],
            row["is_nullable"],
            row["column_default"],
            row["key_constraint"],
            row["column_comment"],
            row["field_description"],
        ])

    ws3 = wb.create_sheet("索引")
    ws3.append(["schema", "表名", "索引名", "定义"])
    for key, indexes in catalog["indexes_by_table"].items():
        for idx in indexes:
            ws3.append([idx["schema_name"], idx["table_name"], idx["index_name"], idx["index_definition"]])

    ws4 = wb.create_sheet("约束")
    ws4.append(["schema", "表名", "类型", "名称", "字段", "引用表", "引用字段"])
    for key, cons in catalog["constraints_by_table"].items():
        for con in cons:
            ref_table = ""
            if con.get("foreign_table_schema") and con.get("foreign_table_name"):
                ref_table = f"{con['foreign_table_schema']}.{con['foreign_table_name']}"
            ws4.append([
                con["schema_name"],
                con["table_name"],
                con["constraint_type"],
                con["constraint_name"],
                con.get("columns") or "",
                ref_table,
                con.get("foreign_columns") or "",
            ])

    for sheet in wb.worksheets:
        sheet.freeze_panes = "A2"
        for cell in sheet[1]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="4F81BD")
            cell.alignment = Alignment(vertical="center")
        for column_cells in sheet.columns:
            max_len = 0
            col = column_cells[0].column
            for cell in column_cells[:1000]:
                value = "" if cell.value is None else str(cell.value)
                max_len = max(max_len, min(len(value), 60))
            sheet.column_dimensions[get_column_letter(col)].width = max(10, min(max_len + 2, 60))
        for row in sheet.iter_rows():
            for cell in row:
                cell.alignment = Alignment(vertical="top", wrap_text=True)

    wb.save(XLSX_PATH)
    return True


def write_docx(meta, catalog):
    try:
        from docx import Document
        from docx.shared import Inches
    except Exception:
        return False

    document = Document()
    document.add_heading("scrape_data 数据库说明文档", 0)
    document.add_paragraph(f"生成时间：{meta['generated_at']}")
    document.add_paragraph("数据库：scrape_data")
    document.add_paragraph(f"表数量：{len(meta['tables'])}；字段数量：{len(meta['columns'])}")

    document.add_heading("表清单", level=1)
    table = document.add_table(rows=1, cols=4)
    table.style = "Table Grid"
    hdr = table.rows[0].cells
    hdr[0].text = "Schema"
    hdr[1].text = "表名"
    hdr[2].text = "行数"
    hdr[3].text = "表说明"
    for t in catalog["tables"]:
        key = (t["schema_name"], t["table_name"])
        cells = table.add_row().cells
        cells[0].text = t["schema_name"]
        cells[1].text = t["table_name"]
        cells[2].text = str(t.get("row_count", ""))
        cells[3].text = t.get("table_comment") or TABLE_DESC.get(key, "")

    for t in catalog["tables"]:
        key = (t["schema_name"], t["table_name"])
        document.add_heading(f"{t['schema_name']}.{t['table_name']}", level=1)
        document.add_paragraph(f"表说明：{t.get('table_comment') or TABLE_DESC.get(key, '暂无表注释。')}")
        document.add_paragraph(f"当前行数：{t.get('row_count', '')}")

        field_table = document.add_table(rows=1, cols=7)
        field_table.style = "Table Grid"
        headers = ["序号", "字段名", "类型", "必填", "默认值", "键/索引", "字段说明"]
        for i, header in enumerate(headers):
            field_table.rows[0].cells[i].text = header
        for column in catalog["columns_by_table"][key]:
            col = column["column_name"]
            tags = []
            if col in catalog["pk_cols"][key]:
                tags.append("PK")
            if col in catalog["unique_cols"][key]:
                tags.append("UNIQUE")
            if col in catalog["indexed_cols"][key]:
                tags.append("IDX")
            cells = field_table.add_row().cells
            cells[0].text = str(column["ordinal_position"])
            cells[1].text = col
            cells[2].text = column["formatted_type"]
            cells[3].text = "否" if column["is_nullable"] == "YES" else "是"
            cells[4].text = str(column.get("column_default") or "")
            cells[5].text = ", ".join(tags)
            cells[6].text = description_for(column)

    for section in document.sections:
        section.top_margin = Inches(0.6)
        section.bottom_margin = Inches(0.6)
        section.left_margin = Inches(0.5)
        section.right_margin = Inches(0.5)

    document.save(DOCX_PATH)
    return True


def main():
    meta = json.loads(META_PATH.read_text(encoding="utf-8"))
    catalog = build_catalog(meta)
    write_markdown(meta, catalog)
    write_csv(catalog)
    excel_ok = write_excel(catalog)
    docx_ok = write_docx(meta, catalog)
    print(MD_PATH)
    print(CSV_PATH)
    print(XLSX_PATH if excel_ok else "xlsx skipped")
    print(DOCX_PATH if docx_ok else "docx skipped")
    print(f"tables={len(meta['tables'])} columns={len(meta['columns'])}")


if __name__ == "__main__":
    main()

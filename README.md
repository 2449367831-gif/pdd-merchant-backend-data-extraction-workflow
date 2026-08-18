# PDD Sales n8n Workflow Helpers

这是拼多多销售数据抓取、SKU 匹配和 n8n 双接口上传流程的公开版辅助代码。

## 内容

- `build_n8n_dual_interface_v2.mjs`：生成双接口工作流结构。先上传新增 SKU 映射，再上传销售数据。
- `build_n8n_dual_interface.mjs`：旧版单销售接口工作流构建器，保留用于兼容历史流程。
- `validate_n8n_builder.mjs`：检查工作流节点、连接、Code 节点语法和接口字段。
- `pdd_capture_split_by_supplier_price*.js`：n8n Code 节点使用的抓取脚本版本。

## 安全要求

仓库不包含数据库连接串、账号密码、Cookie、API Token、销售明细或请求样例。运行时凭据必须放在 n8n Credential、环境变量或密钥管理系统中，不要写入工作流 JSON 或代码。

接口地址通过环境变量注入：

```powershell
$env:SKU_UPLOAD_URL = 'http://<target-host>/xh/api/st/importSkuMapping'
$env:SALES_UPLOAD_URL = 'http://<target-host>/xh/api/st/importOrderData'
$env:ORDER_UPLOAD_URL = 'http://<target-host>/xh/api/st/importOrder'
```

默认值是 localhost 占位地址，不能直接用于生产或 UAT 上传。

## 本地检查

```powershell
pnpm install
pnpm validate
```

验证通过后，再把构建器接入已有 n8n 工作流。上传前应在 n8n 中确认：

1. SKU 上传节点只发送新增且已匹配的 `skuData`。
2. SKU 上传成功后再等待并进入销售上传。
3. 销售接口只发送接口约定的 `data` 字段。
4. 批次按来源订单拆分，失败批次保留批次号、来源订单和原始响应。
5. 所有 HTTP 节点使用 n8n 的错误继续策略时，必须在后续日志节点记录失败，不得静默吞错。


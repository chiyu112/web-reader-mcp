# Web Reader MCP 傻瓜包

这个 MCP 用来让 AI 小手机读取公开网页链接内容。

## 部署目录

建议上传到：

```bash
/www/wwwroot/web-reader-mcp
```

## 安装

```bash
cd /www/wwwroot/web-reader-mcp
bash install.sh
```

## 配置

```bash
nano .env
```

把：

```env
WEB_READER_API_KEY=PUT_A_NEW_LONG_WEB_READER_API_KEY_HERE
```

改成你自己的长密码。

## 启动测试

```bash
npm start
```

新开一个 SSH 窗口测试：

```bash
curl http://127.0.0.1:8790/health
```

## 后台运行

```bash
pm2 start server.js --name web-reader-mcp
pm2 save
pm2 status
```

## Nginx 反向代理

把 /web-reader-mcp/ 转发到 8790：

```bash
sed -i '/location \/crm-mcp\//i\    location /web-reader-mcp/ { proxy_pass http://127.0.0.1:8790/; }' /etc/nginx/sites-available/your-domain.com
nginx -t
systemctl reload nginx
```

测试：

```bash
curl https://your-domain.com/web-reader-mcp/health
```

## 测试 MCP 工具列表

```bash
curl -X POST https://your-domain.com/web-reader-mcp/mcp \
  -H "Authorization: Bearer 你的WEB_READER_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

## 测试读取网页

```bash
curl -X POST https://your-domain.com/web-reader-mcp/mcp \
  -H "Authorization: Bearer 你的WEB_READER_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"read_url","arguments":{"url":"https://example.com","maxChars":3000}}}'
```

## AI 小手机配置

URL：

```text
https://your-domain.com/web-reader-mcp/mcp
```

Header：

```text
Authorization: Bearer 你的WEB_READER_API_KEY
```

工具：

- read_url
- summarize_url
- extract_links

## 注意

第一版是轻量读取器，适合普通公开网页、官网、博客、产品页。需要登录、强风控、纯动态加载的网站可能读不到完整内容。

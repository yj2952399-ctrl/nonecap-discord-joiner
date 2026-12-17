# NoneCap Discord Joiner

Discord の招待にトークンで参加する Web ツール。hCaptcha は [NoneCap](https://nonecap.com/api-reference/) の hCaptcha Solver API で解決します。
変数（トークン・招待・APIキー・プロキシ・速度設定）はすべて画面上で入力し、ブラウザの localStorage にのみ保存します。

## 仕組み

1. `GET /invites/{code}` で招待を検証
2. `POST /invites/{code}` → `captcha-required` が返れば `captcha_sitekey` / `captcha_rqdata` / `captcha_rqtoken` を取得
3. NoneCap `POST /v1/solves`（`hcaptcha_enterprise`）でトークン取得。レスポンスの `user_agent` を以降の Discord リクエストに使用
4. `X-Captcha-Key` / `X-Captcha-Rqtoken` / `X-Captcha-Session-Id` と `captcha_key` を付けて再送信
5. 429 は `retry_after` を待って再試行、`invalid-response` は再解決
6. 成否を NoneCap の feedback API に報告

プロキシを入れた場合、Discord へのリクエストとキャプチャ解決の両方で同じプロキシを使います（enterprise sitekey はトークンと送信元 IP の一致が効くため）。

## ローカル

```bash
npm install
npm run dev
# http://localhost:3000
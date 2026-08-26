# AI活用ログ (Vercel版)

作業メモを雑に書く → AIが整理 → 自分で編集 → Markdownをコピーして `ai-log.md` に追記、するための個人用ツール。

```
ログアプリ(index.html)
   ↓
Vercel API(api/organize.js)
   ↓
Gemini API
   ↓
整理されたログ(JSON)
   ↓
自分で確認・修正(画面上で編集可能)
   ↓
Markdownをコピー
```

Geminiが生成した内容をそのままGitHubに出すのではなく、必ず自分で内容を確認・修正してからコピーする設計です(整理結果は保存前もMarkdownプレビューも編集可能)。

## 構成
- `index.html` — フロントエンド一式(保存先は`localStorage`、このブラウザ内のみに保存されます)
- `api/organize.js` — Vercelのserverless function。Gemini APIキーはここでのみ使い、ブラウザには一切渡しません。

## デプロイ手順(Vercel)

1. このフォルダをGitHubリポジトリにpushする(`.env`は`.gitignore`済みなのでAPIキーは含まれません。念のためpush前に`git status`で確認してください)
2. [vercel.com](https://vercel.com) でそのリポジトリをImport
3. Vercelのプロジェクト設定 → Environment Variables で以下を追加
   - `GEMINI_API_KEY` — Google AI Studio(aistudio.google.com)で発行したAPIキー
   - `GEMINI_MODEL`(任意) — 使用するモデル名。未設定時は `gemini-flash-latest` を使用します。これはGoogleが提供する「常に最新のFlashモデルを指すエイリアス」で、特定モデルの廃止に振り回されにくくなっています(最新情報は https://ai.google.dev/gemini-api/docs/models で確認できます)
   - `APP_ACCESS_KEY` — このアプリ専用の合言葉(自分で決めた任意の文字列)。設定しておくと、URLを知らない第三者がこのアプリ経由でAPIを叩けなくなります(=無料枠を勝手に消費されるのを防ぐ簡易的な対策)。未設定の場合、このチェックはスキップされます
4. Deploy
5. デプロイ後、アプリ画面の「合言葉」欄に3で設定した`APP_ACCESS_KEY`と同じ文字列を入力する(ブラウザの`localStorage`に保存され、以後は自動で送信されます)

これだけで `https://(プロジェクト名).vercel.app` でアプリが使えるようになります。

## セキュリティについて

- `GEMINI_API_KEY` はブラウザに一切送信されません。`api/organize.js`(サーバー側)でのみ使用し、レスポンスにも含まれません
- `/api/organize` には以下の制限があります
  - 作業メモ: 4000文字まで、トピック: 200文字まで
  - リクエスト全体のサイズ: 20KBまで
  - 同一IPからのリクエスト: 1時間に30回まで(簡易的なレート制限。サーバーレス関数のインスタンスがリセットされると回数もリセットされるため、完全な防御ではありません。無料枠自体にもGoogle側のレート制限があります)
  - `APP_ACCESS_KEY` による簡易認証(前述)
- Gemini APIからのエラー内容はサーバーのログにのみ出力し、ユーザーには汎用的なメッセージのみを返します(APIキーや内部エラーの詳細が画面に表示されることはありません)

### 送信データについて(重要)
「ログを整理する」を押すと、日付を除く入力内容(トピック・工程・使用AI・作業メモの本文)がGoogleのGemini APIに送信され、AIによる整理処理に使われます。作業メモには、個人情報や機密情報を書かないようにしてください。

特に無料枠(Free tier)は、送信したデータがGoogleのモデル改善に利用される場合があります(有料ティアではオプトアウトされます)。最新のデータ取り扱い方針は、Google AI for Developersの利用規約(https://ai.google.dev/gemini-api/terms )で必ず確認してください。

## ローカルで試す場合
Live Server(VSCode拡張)では `api/organize.js` が動きません。静的ファイルしか配信できないためです。
ローカルでAPI込みで試したい場合はVercel CLIを使ってください。

```
npm i -g vercel
vercel dev
```

`.env` ファイルに以下を書いてから実行すると、ローカルでも環境変数が読み込まれます。

```
GEMINI_API_KEY=xxxxxxxx
GEMINI_MODEL=gemini-flash-latest
APP_ACCESS_KEY=your-passphrase
```

(`.env` は絶対にGitHubにpushしないでください。`.gitignore` に追加済みです)

## 保存データについて
ログの保存先は`localStorage`なので、ブラウザ・端末をまたぐと引き継がれません。複数端末で使いたくなったら、DB(Vercel KV/Postgresなど)への移行を検討してください。

## モデルについて
Gemini APIは個別のモデル(例: `gemini-2.5-flash`)を、案内された廃止予定日より前に突然使えなくする(404を返す)ことがあります。これを避けるため、このアプリはデフォルトで `gemini-flash-latest` という「常に最新世代のFlashモデルを指すエイリアス」を使っています。特定バージョンを固定したい場合のみ `GEMINI_MODEL` でモデル名を直接指定してください。

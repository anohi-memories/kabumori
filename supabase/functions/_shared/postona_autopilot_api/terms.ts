import type { Terms } from "./wire.ts";

// Canonical draft held on the server. Publication requires separately approved wording.
export const TEMP_TERMS: Readonly<Terms> = Object.freeze({
  version: "m4b-draft-v1",
  text:
    "自動投稿では投稿前の確認はありません。選んだSNSに、設定したテーマ・口調・回数・時間帯に基づきAIが自動投稿します。一時停止やオフで停止できます。すでに送信を始めた投稿は、止められないことがあります。",
});

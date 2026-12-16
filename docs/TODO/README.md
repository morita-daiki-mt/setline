# Setline TODO

実装前から完了までの作業書を置くディレクトリです。確定した仕様は `docs/` 直下の各設計文書を正本とし、完了したTODOも作業記録として残します。

Codexで実装を行うときは、リポジトリ内の [`setline-implementation-journal`](../../.agents/skills/setline-implementation-journal/SKILL.md) SkillがこのTODOを作成・更新します。明示的に使う場合は、依頼に `$setline-implementation-journal` を含めます。

日本語のTODOは [`japanese-tech-writing`](../../.agents/skills/japanese-tech-writing/SKILL.md) を使って、論理関係と表記を整えます。
TODOは作業状況を素早く確認する文書なので、説明文向けの [`cognitive-rhythm-writing`](../../.agents/skills/cognitive-rhythm-writing/SKILL.md) は原則としてGUIDEへ適用します。

## Active

- [M8 XLSX のセル読み取り](M8_XLSX_PARSER_TODO.md)

- [M6: 端末間の後勝ち保存](M6_LAST_WRITE_WINS_TODO.md)

- [M5: 推薦エンジン](M5_RECOMMENDATION_ENGINE_TODO.md)
- [M4: セッションのオンライン版](M4_ONLINE_WORKOUT_SESSIONS_TODO.md)

## Completed
- [M9 公開用ファイルの整理](M9_PUBLIC_FILES_TODO.md)
- [M2: D1と認証](M2_AUTHENTICATION_TODO.md)
- [M3: 種目、プログラム、サイクル](M3_PROGRAMS_AND_CYCLES_TODO.md)
- [M6: オフラインPWA](M6_OFFLINE_PWA_TODO.md)
- [M7: 履歴と分析](M7_HISTORY_AND_ANALYTICS_TODO.md)
- [M7: 種目別の進捗](M7_EXERCISE_PROGRESS_TODO.md)

## 命名規則

`M<ロードマップ番号>_<英語の作業名>_TODO.md`

- 例: `M2_AUTHENTICATION_TODO.md`
- 作業名は大文字のsnake caseにする
- 1ファイルに1マイルストーンまたは1つの独立した作業を置く
- 実施項目はMarkdown checkboxで管理する
- 全項目完了かつ変更のmain反映後、TODOファイルを削除せず、リンクをActiveからCompletedへ移す
- この一覧用の `README.md` だけは命名規則の例外とする

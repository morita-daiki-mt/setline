# Setline 実装ガイド

完了した実装について、コマンド、効果、採用理由、代替案、検証結果を初学者向けに記録します。

Codexで実装を行うときは、リポジトリ内の [`setline-implementation-journal`](../../.agents/skills/setline-implementation-journal/SKILL.md) SkillがTODOと対応づけてこのガイドを更新します。明示的に使う場合は、依頼に `$setline-implementation-journal` を含めます。

GUIDEの執筆と推敲では、次の文章Skillを併用します。

- [`japanese-tech-writing`](../../.agents/skills/japanese-tech-writing/SKILL.md)：技術的な正確さ、段落構成、表記、冗長さを点検する
- [`cognitive-rhythm-writing`](../../.agents/skills/cognitive-rhythm-writing/SKILL.md)：説明文の緩急、問いの回収、読み進めやすさを点検する

`cognitive-rhythm-writing` は `japanese-tech-writing` の併用を指示しているため、GUIDEでは必ず両方を読みます。

## なぜSkillなのか

この記録には、実装のまとまり、採用理由、残すべき学習内容の判断が必要です。そのため、イベントごとにコマンドを自動実行するHookではなく、実装の文脈を読めるSkillを採用しています。

## Guides

- [M8 XLSX のセル読み取り](M8_XLSX_PARSER.md)

- [M9 ローカル設定と公開用サンプル](M9_PUBLIC_FILES.md)
- [M7 種目別の進捗](M7_EXERCISE_PROGRESS.md)
- [M7 履歴一覧と詳細](M7_HISTORY_AND_ANALYTICS.md)
- [M2 D1と認証](M2_AUTHENTICATION.md)

- [M3: 種目、プログラム、サイクル](M3_PROGRAMS_AND_CYCLES.md)
- [M4: セッションのオンライン版](M4_ONLINE_WORKOUT_SESSIONS.md)（Day全体のスキップを追記）
- [M5: 推薦エンジン](M5_RECOMMENDATION_ENGINE.md)
- [M6: オフラインPWA](M6_OFFLINE_PWA.md)（端末間の後勝ち保存を追記）

## 命名規則

`M<ロードマップ番号>_<英語の実装名>.md`

- 例: `M2_AUTHENTICATION.md`
- 実装名は大文字のsnake caseにする
- 1ファイルに1マイルストーンまたは1つの独立した実装を記録する
- 概要、実行コマンド、効果、採用理由、代替案、検証結果、次の作業を含める
- 実装完了後もGUIDEファイルとこの一覧のリンクを削除せず、学習資料として残す
- この一覧用の `README.md` だけは命名規則の例外とする

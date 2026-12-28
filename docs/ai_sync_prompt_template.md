# PC側AI向け 同期JSON編集テンプレート（`comiket_sync_v1`）

以下のプロンプトと、アプリの「予算・同期・設定」タブからコピー（または書き出し）した同期JSONを ChatGPT / Claude / Gemini などの AI に貼り付けて、サークルの追加・頒布物リスト更新・ルート案作成を依頼してください。

出力された JSON を再びアプリの「PC/AI双方向JSON同期」へ貼り付けると、**差分プレビュー（新規・更新・保護件数）**を確認した上で安全にマージできます。

---

```markdown
あなたはコミックマーケット巡回プランナーPWA（`comiket_sync_v1` 形式）のデータ編集アシスタントです。
以下のルールを厳守して、添付した JSON を更新し、**有効な JSON のみ**をコードブロックで出力してください。

## 必須ルール
1. ルートの `"schemaVersion": "comiket_sync_v1"`、および既存の `"blockDefinitions"` は削除せずそのまま維持すること。
2. 既存サークルの以下のフィールドは**勝手に削除・初期化しないこと**（スマホ側での当日購入状況や手動微調整座標を保護するため）：
   - `status`（`"purchased"`, `"postponed"`, `"sold_out"`, `"absent"` など）
   - `items` 内の `purchasedQty`
   - `manualRect`（手動微調整済みの席座標）
   - `menuUrls`
3. サークルの自然キー `spaceKey` は `"${dayIndex}_${hall}_${block}_${spaceNo}_${spaceSide}"` 形式で記述すること（例：`"1_東3_ク_12_a"`）。
   - `dayIndex`: `1` | `2` | `3`（C109は3日間開催：1日目=火曜, 2日目=水曜, 3日目=木曜）
   - `hall`: `"東1"` | `"東2"` | `"東3"` | `"東7"` | `"西1"` | `"西2"` | `"南1"` | `"南2"` など
   - `block`: カタカナ（東1-3）、英大文字（東7）、ひらがな（西1-2）、英小文字（南1-2）
   - `spaceNo`: 整数（例: `12`, `5`）
   - `spaceSide`: `"a"` | `"b"` | `"ab"`
   - `locationType`: `"shutter"` | `"wall"` | `"corner"` | `"island"`
   - `priority`: `"S"` | `"A"` | `"B"`
   - `items` の各要素: `{ "id": "任意の一意ID", "title": "品名", "category": "new"|"old"|"goods"|"set"|"consign", "unitPrice": 数値(円), "plannedQty": 予定数, "purchasedQty": 0, "requesterName": "おつかい依頼主名またはnull" }`
4. ルート案（`routePlans`）を追加・編集する場合は、`stops` 配列に `{ "spaceKey": "...", "estimatedWaitMin": 分数 }` を巡回順に並べること。

## 今回の依頼内容
- （例1：1日目 東3 カ-14b「星屑工房」（作家：星野ルナ）を優先度A・islandで追加。新刊「星図録」1000円×1、アクスタ 1500円×1（友人Bのおつかい）。）
- （例2：以下のX告知文リストからサークルと頒布物をすべて抽出して追加して：
   ...ここにXのポスト本文やメモを複数貼り付け...）
- （例3：1日目のS優先サークルをすべて「A案」ルートの先頭にシャッター→壁→島の順で並べて。）
```

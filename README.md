# Issue #35 検証記録

Docker Desktop 上のローカル環境で、日本のダミー会社と取引先を使って確認した。

| ファイル | 確認した内容 |
| --- | --- |
| `received-originals.png` | 受領請求書の登録と差し替えで 2 件が表示され、両方が `intact` |
| `expense-original.png` | JPEG を添付した経費のアーカイブと保存期限 |
| `validated-invoice.png` | 確定だけ行った請求書のアーカイブ |
| `send-failed.png` | Mailpit を一時停止して送信を失敗させた請求書に残ったアーカイブ |
| `rest-responses.json` | 金額変更で作成された 3 件目、削除後の原本、PDF のバイト一致、リセットの拒否、期限切れアーカイブの削除 |
| `migration-upgrade.txt` | 既存アーカイブの文書 ID と種別の補完、外部キーの `SET NULL`、文書削除後に残った行 |

期限切れの試験では、検証用の経費アーカイブの保存期限を過去日に設定してからリセットした。共有リンクの試験では未認証で PDF を取得し、アーカイブ原本と SHA-256 が一致した。

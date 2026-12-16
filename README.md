# ParkScope

駐車場のカメラ設置条件と画角を確認する、ブラウザーで動くシミュレーターです。

## 起動方法

プロジェクトのディレクトリで簡易 HTTP サーバーを起動します。

```sh
python3 -m http.server 4173
```

ブラウザーで <http://localhost:4173> を開いてください。デモ用の画面は API キーなしで操作できます。

## GitHub Pages で公開する

1. このプロジェクトを GitHub リポジトリの `main` ブランチに push します。
2. リポジトリの **Settings → Pages → Build and deployment → Source** で **GitHub Actions** を選択します。
3. `main` ブランチへの push、または Actions の **Deploy static site to GitHub Pages** を手動実行すると公開されます。

デプロイ完了後、**Settings → Pages** に表示される URL からアクセスできます。ビルド手順や外部依存のインストールは不要です。デフォルトブランチが `main` 以外の場合は `.github/workflows/pages.yml` の対象ブランチも変更してください。

## Google 航空写真を使う

1. Google Cloud プロジェクトで **Maps JavaScript API** を有効にし、請求先アカウントを設定します。
2. API キーを作成し、可能であれば HTTP リファラー制限と Maps JavaScript API の API 制限を設定します。
3. アプリ左下の「Google Maps API キーを設定」からキーを入力して接続します。

キーはこのブラウザーの `localStorage` に保存されます。ブラウザーから Google Maps を読み込むため、キーはページ上で使用されます。公開環境ではキーのリファラー制限を必ず設定してください。

## シミュレーションについて

PC向けの画面です。カメラを複数追加し、一覧から選択してそれぞれの設置高さ・水平画角・俯角・方位を調整できます。航空写真上のマーカーをマウスでドラッグすると設置位置が移動します。撮影範囲とカメラ視点を更新し、範囲の幅・奥行・面積を概算します。垂直画角は16:9の映像比率から推定します。

カメラ視点は Google Maps の傾斜表示による近似です。実際のレンズ投影、障害物、地形差、カメラセンサー仕様は反映しません。

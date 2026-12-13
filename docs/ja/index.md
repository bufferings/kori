---
layout: home

hero:
  name: 'Kori'
  text: 'TypeScriptの薄いハンドラーフレームワーク'
  tagline: 'Web標準の上で、戻り値から型が育つコンテキスト。バリデーションとOpenAPIを標準構成で'
  actions:
    - theme: brand
      text: はじめる
      link: /ja/guide/getting-started
    - theme: alt
      text: Koriとは？
      link: /ja/guide/what-is-kori
    - theme: alt
      text: GitHubで見る
      link: https://github.com/bufferings/kori

features:
  - title: 戻り値で型が育つコンテキスト
    details: ステップは ctx.withReq(...) を返すことでリクエストコンテキストに値を足します。next() のミドルウェアも書き換えもなく、ハンドラーの ctx の型は、その前に実際に動くステップから決まります。
  - title: イミュータブルな値
    details: どのメソッドも新しい値を返し、ルートは登録された値のチェーンだけを実行します。ルートが何を実行するかは、その値を見ればわかります。
  - title: 少ない概念
    details: 値、ステップ、ルート、プラグイン。ステップの付け忘れのようなミスは、コンパイル時か ready() の時点で、ファイルと行つきで知らせます。
  - title: バリデーションとOpenAPIが標準構成
    details: Standard Schema対応のライブラリ（Zod、Valibot、ArkTypeなど）でリクエストとレスポンスを検証し、同じスキーマがOpenAPIドキュメントでルートを説明します。
  - title: Web標準の小さなコア
    details: コアが使うのは Request、Response、fetch だけで、Node.js固有のコードはありません。Node.jsサーバー、ロガー、OpenAPI、CORSは別パッケージです。
  - title: fetch が動くところで動く
    details: Node.jsではグレースフルシャットダウンつきで。Bun、Deno、Cloudflare Workersでは ready() の fetch 関数をそのまま渡します。
---

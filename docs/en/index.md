---
layout: home

hero:
  name: 'Kori'
  text: 'A thin handler framework for TypeScript'
  tagline: 'Web standards, typed context from returned values, validation and OpenAPI by default'
  actions:
    - theme: brand
      text: Get Started
      link: /en/guide/getting-started
    - theme: alt
      text: What is Kori?
      link: /en/guide/what-is-kori
    - theme: alt
      text: View on GitHub
      link: https://github.com/bufferings/kori

features:
  - title: Typed context from returned values
    details: A step adds to the request context by returning ctx.withReq(...). No next() middleware, no mutation; a handler's ctx type comes from the steps that really run before it.
  - title: Immutable values
    details: Every method returns a new value, and a route runs exactly the chain it was registered on. What a route runs is what its value says.
  - title: Few concepts
    details: Values, steps, routes and plugins. Mistakes such as a dropped step are reported at compile time or by ready(), with the file and line.
  - title: Validation and OpenAPI by default
    details: Standard Schema libraries (Zod, Valibot, ArkType, ...) validate requests and responses, and the same schemas describe the routes in an OpenAPI document.
  - title: Small core on Web standards
    details: The core uses Request, Response and fetch only, with no Node.js-specific code. Node.js server, logger, OpenAPI and CORS are separate packages.
  - title: Runs where fetch runs
    details: Node.js with graceful shutdown, or Bun, Deno and Cloudflare Workers with the fetch function from ready().
---

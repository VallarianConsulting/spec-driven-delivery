# Web app question pack

Extra questions for web-app projects, and what each is for. Select this pack
when the target repo is a web app; the product owner can override.

## Questions

- **web-framework**: What framework is it built on, and is it server-rendered or client-rendered?
  - why: it determines routing, data fetching, and hosting
- **web-auth**: How do users authenticate — session, OAuth, or SSO?
  - why: auth shapes the middleware and the security posture
- **web-hosting**: Where does it run, and who operates it?
  - why: hosting determines deploy, scaling, and on-call
- **web-browsers**: Which browsers and devices must it support?
  - why: it sets the compatibility and the test scope
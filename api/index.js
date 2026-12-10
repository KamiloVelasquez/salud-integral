import { createApp } from "../server/app.js";

const { app } = createApp({
  secure: true,
  trustProxy: true,
});

export default app;

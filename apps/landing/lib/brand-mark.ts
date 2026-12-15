import fs from "node:fs";
import path from "node:path";

/** The NordStern mark as a data URI, for icons and share images that render outside the page. */
export const mark = (file = "site/mark.png") =>
  `data:image/png;base64,${fs.readFileSync(path.join(process.cwd(), "public", file)).toString("base64")}`;

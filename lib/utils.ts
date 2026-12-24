import { createCn } from "cn/config";

/**
 * Class merging that knows GameSmith's own type scale (app/globals.css).
 * Without this, `text-display-sm` looks like a text colour, so a later
 * `text-foreground` silently removed the size (sheet and dialog titles).
 */
export const cn = createCn({
  extend: {
    classGroups: {
      "font-size": [{ text: ["display-2xl", "display-xl", "display-lg", "display-md", "display-sm", "micro"] }],
    },
  },
});

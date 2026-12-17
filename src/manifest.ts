import { Mic } from "lucide-react";
import { createElement, lazy } from "react";

import routes from "./routes";

// Passes the open form to `FillyGlobal`, which holds the widget app-wide.
const FillyScribeBridge = lazy(
  () => import("./components/filly/FillyScribeBridge"),
);

const FillyGlobal = lazy(() => import("./components/filly/FillyGlobal"));

const FillyProfileSection = lazy(
  () => import("./components/filly/FillyProfileSection"),
);

const manifest = {
  plugin: "care-filly-fe",
  routes,
  extends: ["Scribe", "GlobalMount", "UserProfileSections"],
  components: {
    Scribe: FillyScribeBridge,
    GlobalMount: FillyGlobal,
    UserProfileSections: FillyProfileSection,
  },
  userNavItems: [
    {
      name: "Filly",
      url: "filly",
      icon: createElement(Mic, { className: "h-4 w-4" }),
    },
  ],
  devices: [],
} as const;

export default manifest;

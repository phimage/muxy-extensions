import { SplashPanel } from "@/panel/app";
import "@/styles/global.css";

// The quick launcher is the panel itself in a modal, which closes once a terminal opened.
const root = document.getElementById("root");
if (root) new SplashPanel(root, { onLaunched: () => window.muxy.lifecycle.close() }).start();

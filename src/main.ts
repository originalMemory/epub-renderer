import "./style.css";
import "./pageLengths.js";
import { startReader } from "./pageManager";

if (typeof window.flutter_inappwebview?.callHandler === "function") {
  startReader();
} else {
  window.addEventListener("flutterInAppWebViewPlatformReady", startReader, { once: true });
}

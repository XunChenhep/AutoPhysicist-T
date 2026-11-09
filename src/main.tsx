import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <React.Suspense fallback={<p role="status">Loading AutoPhysicist...</p>}>
      {/* The original English workspace uses a v4-only transport adapter. */}
      {React.createElement(new URLSearchParams(window.location.search).get("v4ControlTest") === "1"
        ? React.lazy(() => import("./V4ControlLab"))
        : React.lazy(() => import("./App")))}
    </React.Suspense>
  </React.StrictMode>
);

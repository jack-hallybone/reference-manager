import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// vite.config.ts's test block leaves `globals` off, so Testing Library's own auto-cleanup never registers and one test's render() would leak into the next.
afterEach(cleanup);

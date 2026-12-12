import { authDestination } from "@/lib/authDestination";

it.each([null, "https://outside.invalid", "//outside.invalid", "/auth", "/study/..\\/outside.invalid", "javascript:void(0)"])(
  "falls back to the dashboard for %s",
  (value) => expect(authDestination(value)).toBe("/dashboard"),
);

it.each(["/study/graphs?id=job_1", "/dashboard?id=old", "/upload", "/settings"])(
  "keeps a protected destination %s",
  (value) => expect(authDestination(value)).toBe(value),
);

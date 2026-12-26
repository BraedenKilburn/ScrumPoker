import { describe, it, expect, spyOn, beforeAll, afterEach, type Mock } from "bun:test";
import { logger } from "../logger";

describe("Logger", () => {
  let consoleLogSpy: Mock<typeof console.log>;
  let consoleErrorSpy: Mock<typeof console.error>;

  beforeAll(() => {
    // Prevent actual console output during tests
    consoleLogSpy = spyOn(console, "log").mockImplementation(() => {});
    consoleErrorSpy = spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    // Clear mock calls between tests
    consoleLogSpy.mockClear();
    consoleErrorSpy.mockClear();
  });

  it.each(["info", "warn", "error"] as const)(
    "%s logs the tagged message and its data",
    (level) => {
      const spy = level === "error" ? consoleErrorSpy : consoleLogSpy;
      const data = { key: "value" };

      logger[level]("test message", data);

      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0]).toContain(`[${level.toUpperCase()}]`);
      expect(spy.mock.calls[0][0]).toContain("test message");
      expect(spy.mock.calls[0][1]).toBe(data);
    },
  );

  describe("debug", () => {
    it("should log debug message when not in production", () => {
      // Save original NODE_ENV
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "development";

      logger.debug("test debug message");
      expect(consoleLogSpy).toHaveBeenCalledTimes(1);
      expect(consoleLogSpy.mock.calls[0][0]).toContain("[DEBUG]");
      expect(consoleLogSpy.mock.calls[0][0]).toContain("test debug message");

      // Restore original NODE_ENV
      process.env.NODE_ENV = originalEnv;
    });

    it("should not log debug messages in production", () => {
      // Save original NODE_ENV
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";

      logger.debug("test debug message");
      expect(consoleLogSpy).not.toHaveBeenCalled();

      // Restore original NODE_ENV
      process.env.NODE_ENV = originalEnv;
    });
  });
});

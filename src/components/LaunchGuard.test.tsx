// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import LaunchGuard from "./LaunchGuard";

afterEach(cleanup);

describe("LaunchGuard form", () => {
  it("shows field errors and removes stale results until corrected", () => {
    render(<LaunchGuard />);
    const supply = screen.getByLabelText("Collection supply");
    expect(screen.getByText("Projected surplus")).toBeTruthy();
    fireEvent.change(supply, { target: { value: "0" } });
    expect(supply.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Supply must be between 1 and 1,000,000,000.")).toBeTruthy();
    expect(screen.getByText("Check your inputs")).toBeTruthy();
    expect(screen.queryByText("Projected surplus")).toBeNull();
    fireEvent.change(supply, { target: { value: "10000" } });
    expect(screen.getByText("Projected surplus")).toBeTruthy();
  });

  it("selects a stress matrix scenario and updates the result", () => {
    render(<LaunchGuard />);
    fireEvent.click(screen.getByRole("button", { name: "Select 25% sell-through and -60% SOL price: shortfall" }));
    expect((screen.getByLabelText("Expected sell-through") as HTMLInputElement).value).toBe("25");
    expect(screen.getByText("Projected shortfall")).toBeTruthy();
    expect(screen.getByText("25% SOLD / -60% SOL")).toBeTruthy();
  });
});

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Modal } from "../src/components/Modal";

describe("Modal", () => {
  it("dismisses on Escape", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(
      <Modal onDismiss={onDismiss} labelledBy="t">
        <h2 id="t">Title</h2>
      </Modal>,
    );
    await user.keyboard("{Escape}");
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("dismisses on a backdrop click, but not one inside the dialog", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(
      <Modal onDismiss={onDismiss} labelledBy="t">
        <h2 id="t">Title</h2>
        <button>Inside</button>
      </Modal>,
    );
    await user.click(screen.getByText("Inside"));
    await user.click(screen.getByRole("dialog"));
    expect(onDismiss).not.toHaveBeenCalled();

    await user.click(screen.getByRole("dialog").parentElement!);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

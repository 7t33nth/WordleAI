import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { useState } from "react";
import { WheelPicker, type WheelOption } from "./WheelPicker";

const options: WheelOption[] = [
  { value: "en", label: "English" },
  { value: "ru", label: "Russian" },
  { value: "de", label: "German", disabled: true, disabledReason: "Not available" },
];

function Harness({ initial = "en" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <WheelPicker id="test" label="Language" options={options} value={value} onChange={setValue} />
  );
}

describe("WheelPicker", () => {
  it("selects options with the keyboard and skips disabled entries", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const listbox = screen.getByRole("listbox", { name: "Language" });

    listbox.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("option", { name: /Russian/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await user.keyboard("{ArrowRight}");
    // German is disabled, so the selection stays on Russian.
    expect(screen.getByRole("option", { name: /Russian/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("option", { name: /German/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("selects an enabled option on click but ignores a disabled one", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("option", { name: /Russian/ }));
    expect(screen.getByRole("option", { name: /Russian/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await user.click(screen.getByRole("option", { name: /German/ }));
    expect(screen.getByRole("option", { name: /Russian/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});

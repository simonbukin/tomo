import { act, render } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { useGlide } from "./glide";

function LateHost({ shown }: { shown: boolean }) {
  const ref = useGlide<HTMLSpanElement>(".on");
  return shown ? (
    <span ref={ref}>
      <span className="glide" data-testid="glide" />
      <button className="on">one</button>
    </span>
  ) : null;
}

function Toggle() {
  const [shown, setShown] = useState(false);
  return (
    <>
      <button onClick={() => setShown(true)}>show</button>
      <LateHost shown={shown} />
    </>
  );
}

describe("useGlide", () => {
  it("places the block in a host that mounts after the first render", () => {
    const { getByText, getByTestId } = render(<Toggle />);
    act(() => getByText("show").click());
    expect(getByTestId("glide").style.opacity).toBe("1");
  });
});

import "@testing-library/jest-dom/vitest";

// jsdom does not implement smooth scrolling or pointer capture, which the
// wheel picker uses. These no-op stubs keep component tests focused on
// selection behaviour instead of missing browser APIs.
if (typeof Element !== "undefined") {
  Element.prototype.scrollTo = () => {};
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => false;
}

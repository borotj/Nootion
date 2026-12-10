import { expect, it } from "vitest";
import { galleryObjectFit } from "@nootion/shared";

const portrait = { width: 600, height: 840 };
const landscape = { width: 1600, height: 900 };
const square = { width: 500, height: 500 };

it("keeps filling by default, so existing galleries do not change", () => {
  expect(galleryObjectFit({}, portrait)).toBe("cover");
  expect(galleryObjectFit({ previewAspect: "portrait" }, landscape)).toBe("cover");
});

it("applies an explicit fit whatever the image", () => {
  expect(galleryObjectFit({ imageFit: "contain" }, landscape)).toBe("contain");
  expect(galleryObjectFit({ imageFit: "cover" }, portrait)).toBe("cover");
});

it("auto shows the whole image only when its orientation differs from the frame", () => {
  expect(galleryObjectFit({ imageFit: "auto" }, portrait)).toBe("contain");
  expect(galleryObjectFit({ imageFit: "auto" }, landscape)).toBe("cover");
  expect(galleryObjectFit({ imageFit: "auto", previewAspect: "portrait" }, portrait)).toBe("cover");
  expect(galleryObjectFit({ imageFit: "auto", previewAspect: "portrait" }, landscape)).toBe("contain");
  expect(galleryObjectFit({ imageFit: "auto" }, square)).toBe("cover");
  expect(galleryObjectFit({ imageFit: "auto" }, null)).toBe("cover");
  expect(galleryObjectFit({ imageFit: "auto" }, { width: 0, height: 0 })).toBe("cover");
});

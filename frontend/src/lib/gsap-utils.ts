import { gsap } from "gsap";
export function animatePill(
  layer: HTMLElement,
  container: HTMLElement,
  target: HTMLElement,
  previousLeft: number,
  animate: boolean,
) {
  const box = container.getBoundingClientRect(),
    tab = target.getBoundingClientRect();
  const left = tab.left - box.left,
    right = box.width - left - tab.width;
  const state = {
    left: previousLeft,
    right: Number(layer.dataset.right ?? right),
  };
  const paint = () => {
    layer.style.clipPath = `inset(0px ${state.right}px 0px ${state.left}px round 999px)`;
  };
  gsap.killTweensOf(layer);
  const timeline = gsap.timeline({
    onUpdate: paint,
    onComplete: () => {
      layer.dataset.right = String(right);
    },
  });
  if (
    !animate ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    state.left = left;
    state.right = right;
    paint();
    layer.dataset.right = String(right);
    return { left, cleanup: () => timeline.kill() };
  }
  const leading = left > previousLeft ? "right" : "left",
    trailing = left > previousLeft ? "left" : "right";
  timeline
    .to(
      state,
      {
        [leading]: leading === "left" ? left : right,
        duration: 0.36,
        ease: "power3.out",
      },
      0,
    )
    .to(
      state,
      {
        [trailing]: trailing === "left" ? left : right,
        duration: 0.55,
        ease: "power3.inOut",
      },
      0,
    );
  return { left, cleanup: () => timeline.kill() };
}

const ACK_KEY = "raahvue.safetyAck.v1";

export function hasSafetyAck(): boolean {
  try {
    return localStorage.getItem(ACK_KEY) === "1";
  } catch {
    return false;
  }
}

export function mountSafetyGate(): void {
  const gate = document.getElementById("safetyGate");
  const button = document.getElementById("btnSafetyAck");
  if (!gate || !button) return;
  const sync = (): void => {
    const open = !hasSafetyAck();
    gate.classList.toggle("hidden", !open);
    gate.setAttribute("aria-hidden", open ? "false" : "true");
    document.body.classList.toggle("gate-open", open);
  };
  button.addEventListener("click", () => {
    try {
      localStorage.setItem(ACK_KEY, "1");
    } catch {
      /* ignore */
    }
    sync();
  });
  sync();
}

export function mountEyesGuides(): void {
  const template = document.getElementById("eyesTemplate");
  if (!(template instanceof HTMLTemplateElement)) return;
  for (const id of ["eyesLand", "eyesAbout"]) {
    const host = document.getElementById(id);
    if (!host || host.childElementCount) continue;
    host.appendChild(template.content.cloneNode(true));
  }
}

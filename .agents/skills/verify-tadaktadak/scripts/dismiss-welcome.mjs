export async function dismissWelcome(page, activate = (button) => button.click()) {
  const welcome = page.getByRole("dialog", { name: "겨울 거실에 온 걸 환영해요", exact: true });
  await activate(welcome.getByRole("button", { name: "거실 둘러보기", exact: true }));
  await page.locator(".room-panel--welcome").waitFor({ state: "detached" });
}

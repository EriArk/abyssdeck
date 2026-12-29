// Open through the same two levels as the owner. The compact layout may
// already show a different page after a preview, so use the settings search.
export async function visitSetting(page, title = "Оформление") {
  const dialog = page.getByRole("dialog", { name: "Настройки", exact: true });
  await dialog.getByRole("button", { name: "Найти настройку", exact: true }).click();
  await dialog.getByRole("searchbox", { name: "Поиск по настройкам" }).fill(title);
  await dialog
    .locator(".settings-search-results .settings-link")
    .filter({
      has: page.getByText(title, { exact: true }),
    })
    .click();
  await dialog
    .locator("h3.settings-section-title")
    .filter({ hasText: title })
    .filter({ visible: true })
    .first()
    .waitFor();
}

export async function openSettingsHome(page) {
  const button = page
    .getByRole("button", { name: "Настройки", exact: true })
    .filter({ visible: true })
    .first();
  if (!(await button.isVisible())) {
    await page
      .getByRole("button", { name: "Открыть проекты", exact: true })
      .filter({ visible: true })
      .first()
      .click();
  }
  await button.click();
}

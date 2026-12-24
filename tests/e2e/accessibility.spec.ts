import { test, expect } from '@playwright/test';

test('dialogs take focus, close on Escape, and hand focus back', async ({ page }) => {
  await page.goto('/');
  const welcome = page.getByRole('dialog', { name: 'Welcome to Sample Trimmer' });
  await expect(welcome).toBeVisible();
  await expect(page.getByRole('button', { name: 'Get started' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(welcome).toHaveCount(0);

  const about = page.getByRole('button', { name: 'About' });
  await about.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'About Sample Trimmer' })).toBeVisible();
  await page.mouse.click(5, 5); // backdrop
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(about).toBeFocused();
});

test('clicking a setting label toggles its control', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByLabel('Preserve stereo')).toBeChecked();
  await page.getByText('Preserve stereo', { exact: true }).click();
  await expect(page.getByLabel('Preserve stereo')).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Clear all' })).toBeDisabled();
});

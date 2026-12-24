import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { writeLargeKit } from './fixtures';

const COUNT = 150;

test('a large batch scrolls in a fixed box and follows progress to the last file', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'large-kit-'));
  try {
    await page.setViewportSize({ width: 735, height: 864 });
    await page.goto('');
    await page.getByRole('button', { name: 'Get started' }).click();
    await page.locator('input[type=file][webkitdirectory]').setInputFiles(writeLargeKit(dir, COUNT));
    await expect(page.locator('.file-table tbody tr')).toHaveCount(COUNT);
    await expect(page.locator('.waveform-editor')).toBeInViewport();

    await page.getByRole('button', { name: 'Process files' }).click();
    await expect(page.getByRole('dialog', { name: 'Results' })).toBeVisible();
    await expect(page.getByText(`${COUNT} of ${COUNT} · 1 failed`)).toBeVisible();

    // Everything fits one screen, and the box has scrolled to the end.
    const pageOverflow = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    expect(pageOverflow).toBeLessThanOrEqual(0);
    await expect(page.locator('.file-table tbody tr').last()).toBeInViewport();

    // The silent file's long warning wraps instead of squeezing the name column or widening the table.
    const box = page.locator('.file-scroll');
    expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    const name = await page.locator('.file-table tbody td').first().boundingBox();
    expect(name!.width).toBeGreaterThan(200);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

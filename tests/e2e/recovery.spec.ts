import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { encodeWav } from '../../src/audio/wavEncoder';
import { paddedTone } from './fixtures';

test('ignores non-audio files, names what failed, and keeps only the failures', async ({ page }, testInfo) => {
  const dir = testInfo.outputPath('kit');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'good.wav'), encodeWav([paddedTone(44100)], 44100));
  writeFileSync(join(dir, 'silent.wav'), encodeWav([new Float32Array(44100)], 44100));
  writeFileSync(join(dir, 'broken.wav'), new Uint8Array(200));
  writeFileSync(join(dir, 'cover.jpg'), 'x');
  writeFileSync(join(dir, 'readme.txt'), 'x');

  await page.goto('');
  await page.getByRole('button', { name: 'Get started' }).click();
  await page.locator('input[type=file][webkitdirectory]').setInputFiles(dir);
  const rows = page.locator('.file-table tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: 'broken.wav' })).toContainText("Can't read");
  await expect(page.locator('.action-row .readout')).toContainText("1 can't be read");
  await expect(page.locator('.action-row .readout')).not.toContainText('analysed');

  await page.getByRole('button', { name: 'Process files' }).click();
  const results = page.getByRole('dialog', { name: 'Results' });
  await expect(results).toContainText('Failed: 1');
  await expect(results).toContainText('kit/broken.wav');
  await expect(results).toContainText('1 file not trimmed');
  await page.keyboard.press('Escape');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('broken.wav');
});

test('a missed drop cannot replace the app', async ({ page }) => {
  await page.goto('');
  await page.getByRole('button', { name: 'Get started' }).click();
  const prevented = await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['x'], 'x.wav'));
    const target = document.querySelector('.settings-grid')!;
    return ['dragover', 'drop'].map(
      (type) => !target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer })),
    );
  });
  expect(prevented).toEqual([true, true]);
});

test('nothing scrolls sideways on a 320px phone', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('');
  await page.getByRole('button', { name: 'Get started' }).click();
  const file = testInfo.outputPath('a_rather_long_unbroken_sample_name_140bpm_Fsharpminor.wav');
  writeFileSync(file, encodeWav([paddedTone(44100)], 44100));
  await page.locator('input[type=file]:not([webkitdirectory])').setInputFiles(file);
  await expect(page.locator('.size-cell')).toContainText('→');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const overflow = await page.locator('.file-scroll').evaluate((box) => box.scrollWidth - box.clientWidth);
  expect(overflow).toBe(0);
});

test('stopping an Overwrite run leaves just the unfinished files, which then process cleanly', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'File System Access is Chromium-only');
  const COUNT = 80;
  page.on('dialog', (dialog) => void dialog.accept());
  await page.goto('');
  await page.getByRole('button', { name: 'Get started' }).click();
  const wav = Array.from(encodeWav([paddedTone(44100, 1, 1)], 44100));
  await page.evaluate(
    async ({ wav, count }) => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('stopkit', { create: true });
      for (let i = 0; i < count; i++) {
        const out = await (await dir.getFileHandle(`${i}.wav`, { create: true })).createWritable();
        await out.write(new Uint8Array(wav));
        await out.close();
      }
      window.showDirectoryPicker = async () => dir;
    },
    { wav, count: COUNT },
  );
  await page.getByRole('button', { name: 'Choose folder…' }).click();
  await page.getByLabel('Overwrite original').check();
  await expect(page.getByText('Output: replaces the original files')).toBeVisible();

  // Stop from inside the page as soon as something has finished; a round trip could miss the run.
  await page.evaluate(() => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector('.status-done')) return;
      observer.disconnect();
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'Stop processing')?.click();
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await page.getByRole('button', { name: 'Process files' }).click();
  const results = page.getByRole('dialog', { name: 'Results' });
  await expect(results).toContainText('replaced in place');
  await expect(results).not.toContainText('Written to');
  const left = Number((await results.innerText()).match(/Not processed: (\d+)/)![1]);
  await page.keyboard.press('Escape');
  await expect(page.locator('.file-table tbody tr')).toHaveCount(left);
  await expect(page.locator('.wave-body')).toBeVisible();

  await page.getByRole('button', { name: 'Process files' }).click();
  await expect(results).toContainText(`Processed: ${left}`);
  await expect(results).not.toContainText('Failed');
  const folders = await page.evaluate(async () => {
    const names: string[] = [];
    const dir = await window.showDirectoryPicker();
    for await (const handle of dir.values()) if (handle.kind === 'directory') names.push(handle.name);
    return names;
  });
  expect(folders).toEqual([]);
});

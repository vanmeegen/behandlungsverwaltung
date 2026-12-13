import type { Locator, Page } from '@playwright/test';

export class StundennachweisPage {
  readonly page: Page;
  readonly kindSelect: Locator;
  readonly auftraggeberSelect: Locator;
  readonly submit: Locator;
  readonly successToast: Locator;
  readonly successLink: Locator;
  readonly errorBanner: Locator;

  constructor(page: Page) {
    this.page = page;
    this.kindSelect = page.getByTestId('stundennachweis-kindId');
    this.auftraggeberSelect = page.getByTestId('stundennachweis-auftraggeberId');
    this.submit = page.getByTestId('stundennachweis-submit');
    this.successToast = page.getByTestId('stundennachweis-success');
    this.successLink = page.getByTestId('stundennachweis-success-link');
    this.errorBanner = page.getByTestId('stundennachweis-error');
  }

  async goto(): Promise<void> {
    await this.page.goto('/stundennachweis');
  }

  async chooseKind(id: string): Promise<void> {
    await this.kindSelect.selectOption(id);
  }

  async chooseAuftraggeber(id: string): Promise<void> {
    await this.auftraggeberSelect.selectOption(id);
  }

  async submitAndWait(): Promise<void> {
    await this.submit.click();
  }
}

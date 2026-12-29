import { test,expect } from '@playwright/test';
test('separate sources can be compared, adjudicated and reviewed in the browser',async({page})=>{
 await page.goto('/');
 await page.getByLabel('Session mode').selectOption('PILOT');
 await page.getByLabel('Customer name').fill('Fictional company');
 await page.getByLabel('Opportunity name').fill('Reconcile dispatch');
 await page.getByRole('button',{name:'Create session',exact:true}).click();
 await page.getByLabel('Input title').fill('Sales');
 await page.getByLabel('Customer requirements').fill('FR | HIGH | Review disputed dispatch.\nDATA | HIGH | ERP owns dispatch status.');
 await page.getByLabel('I verified the text contains').check();
 await page.getByRole('button',{name:'Save customer input'}).click();
 await expect(page.getByLabel('Active source document')).toHaveValue('DOC_01');
 await page.getByRole('button',{name:'Add separate source document'}).click();
 await page.getByLabel('Input title').fill('Warehouse');
 await page.getByLabel('Customer requirements').fill('SEC | HIGH | Assigned supervisors approve.\nDATA | HIGH | WMS owns dispatch status.');
 await page.getByLabel('I verified the text contains').check();
 await page.getByRole('button',{name:'Save separate source'}).click();
 await expect(page.getByLabel('Active source document')).toHaveValue('DOC_02');
 await page.getByRole('button',{name:'Analyze pilot input'}).click();
 await expect(page.getByTestId('source-reconciliation')).toContainText('Review required');
 await page.getByLabel('Conflict topic').fill('Dispatch authority');
 await page.getByLabel('First source claim').selectOption('SRC_02');
 await page.getByLabel('Second source claim').selectOption('SRC_04');
 await page.getByRole('button',{name:'Record source conflict'}).click();
 await expect(page.getByText('CF_01 · Dispatch authority · OPEN')).toBeVisible();
 await expect(page.getByRole('button',{name:'Approve reviewed scope'})).toBeDisabled();
 await page.getByRole('radio',{name:'Warehouse · DOC_02/SRC_04'}).check();
 await page.getByLabel('Adjudicator alias').fill('Reviewer A');
 await page.getByLabel('Decision rationale').fill('Synthetic decision: WMS owns dispatch.');
 await page.getByRole('button',{name:'Resolve CF_01 and draft selected scope'}).click();
 await expect(page.getByText('CF_01 · Dispatch authority · RESOLVED')).toBeVisible();
 // Existing exact selected requirement is reset for review; losing claim remains excluded.
 await page.getByLabel('Review alias').fill('Reviewer A');
 await page.getByLabel('Cross-source review note').fill('Both sources compared; selected claim reviewed.');
 await page.getByLabel('I compared all current documents').check();
 await page.getByRole('button',{name:'Confirm source reconciliation'}).click();
 await expect(page.getByTestId('source-reconciliation')).toContainText('Cross-source review recorded');
 for(const id of ['FR_01','DATA_01','SEC_01','DATA_02']){
  await page.getByRole('button',{name:'Inspect '+id,exact:true}).click();
  await page.getByRole('button',{name:'Review '+id,exact:true}).click();
  await expect(page.getByTestId('requirement-detail')).toContainText('REVIEWED');
 }
 await expect(page.getByTestId('scope-status')).toContainText('READY_FOR_REVIEW');
 await page.getByRole('button',{name:'Approve reviewed scope'}).click();
 await expect(page.getByTestId('scope-status')).toContainText('APPROVED');
 await page.reload();
 await expect(page.getByTestId('source-reconciliation')).toContainText('Synthetic decision: WMS owns dispatch.');
 await expect(page.getByTestId('scope-status')).toContainText('APPROVED');
});

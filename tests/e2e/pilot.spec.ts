import { test, expect } from '@playwright/test';
test('sanitized new case can be entered, reviewed and resumed through the browser',async({page})=>{
 await page.goto('/');
 await page.getByLabel('Session mode').selectOption('PILOT');
 await page.getByLabel('Customer name').fill('Company A');
 await page.getByLabel('Opportunity name').fill('Order review pilot');
 await page.getByRole('button',{name:'Create session',exact:true}).click();
 await page.getByLabel('Customer requirements').fill('FR | HIGH | Reviewer checks order exceptions.');
 const save=page.getByRole('button',{name:'Save customer input'});
 await expect(save).toBeDisabled();
 await page.getByLabel('I verified the text contains').check();
 await save.click();
 await page.getByRole('button',{name:'Analyze pilot input'}).click();
 await expect(page.getByText('Reviewer checks order exceptions.',{exact:true})).toBeVisible();
 await page.reload();
 await expect(page.getByText('Reviewer checks order exceptions.',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Approve reviewed scope'})).toBeDisabled();
});

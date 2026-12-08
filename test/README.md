# SakuraPay Developer System Test (`test/`)

Folder នេះដើរតួជា **កម្មវិធីរបស់ Developer ខាងក្រៅ** ដែលហៅ API ទៅកាន់ SakuraPay (`https://api.sakurapay.site/api/v1`) និងទទួល Webhooks (ព្រមទាំងវាស់ល្បឿន API call ជា `ms` លើ UI)។

## ១. បើក Developer Test Web UI (Port `5050`)
```bash
node test/server.mjs
```
បន្ទាប់មកបើក៖ `http://localhost:5050`
* អាចបញ្ចូល `API Key` (`sk_test_...`) ផ្ទាល់ខ្លួន ឬចុច **Auto-Setup Sandbox (ABA Static Link / Mock)** ដើម្បីបង្កើត Test Merchant + API Key ស្វ័យប្រវត្តិ។
* បង្កើត Payment (`POST /api/v1/payments`), មើល QR / Checkout link, poll ស្ថានភាព (`GET /api/v1/payments/:id` & `/monitoring`), និងទទួល Webhooks (`POST http://localhost:5050/webhook` ជាមួយការផ្ទៀងផ្ទាត់ HMAC-SHA256)។

## ២. រត់ Automated CLI Test (ក្នុង Terminal)
តេស្តជាមួយ Sandbox Mock ស្វ័យប្រវត្តិ៖
```bash
node test/api-test.mjs
```
ឬតេស្តជាមួយ API Key ផ្ទាល់ខ្លួនរបស់អ្នក៖
```powershell
$env:SAKURAPAY_API_KEY="sk_test_..."
node test/api-test.mjs
```
ឬតេស្តបង្កើត ABA Static Link KHQR ស្វ័យប្រវត្តិ៖
```powershell
$env:SAKURAPAY_TEST_ABA_LINK="https://link.payway.com.kh/ABAPAYiW5910137"
node test/api-test.mjs
```

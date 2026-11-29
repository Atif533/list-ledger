# List Ledger

Free, open-source email list cleaner. It runs in the browser. No paid verification API and no account.

Drop a folder of CSV, Excel, or text files. The app extracts addresses (including `email:password` lines with no header), drops invalid syntax and duplicates, and splits:

- paid / custom domains
- free mail
- iCloud (`icloud.com`, `me.com`, `mac.com`)
- disposable domains
- role inboxes

**Check mail servers · free** asks public DNS whether each domain can receive mail. That costs $0. It does not prove a specific mailbox exists. Mailbox-level checks are what paid verifiers charge for.

## Run it

```bash
npm install
npm run dev
```

Open http://127.0.0.1:8080

## License

MIT. Use it, change it, share it.

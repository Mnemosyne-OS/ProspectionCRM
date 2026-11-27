<div align="center">

<img src="https://raw.githubusercontent.com/Mnemosyne-OS/Mnemosyne-Neural-OS/main/assets/banner-mnemosyne-os.png" width="100%" alt="Mnemosyne OS — Your memory. Your machine. Your rules." />

🌐 [**mnemosyne-os.io**](https://mnemosyne-os.io) — the product&ensp;·&ensp;[**mnemosyne-os.com**](https://mnemosyne-os.com) — for organizations&ensp;·&ensp;📖 [**docs.mnemosyne-os.io**](https://docs.mnemosyne-os.io) — the documentation

</div>

# ProspectionCRM

ProspectionCRM finds companies to contact in official company registries and
follows each one in your own pipelines. It is a cartridge for Mnemosyne OS.
France comes first. Other countries follow one by one.

## Early access

ProspectionCRM is free during early access. A Mnemosyne OS licence will be
required soon. The chip at the top of the app opens the licence page.

## What it does

- **Campaign.** You describe the companies you want: sector, size, area. The
  app searches the registry and shows the results on a map and in a list.
- **Search.** You run one registry search by hand, with every filter the
  registry offers.
- **Profile of your ideal customer.** You write the criteria once. The app
  turns them into a search and ranks each company against them.
- **Pipelines.** Each company gets a record and a stage. Two pipelines come
  ready: Sales (spotted, contacted, replied, demo, proposal, won) and Partner
  recruiting. You rename the stages and add your own pipelines.
- **Qualification.** Your model scores each company against your offer and
  writes the reason. It runs locally or in the cloud. The model receives the
  registry's public facts only.
- **The website.** The app finds the company website, checks it against the
  registry number, and reads the contact details it publishes.
- **First message.** The app drafts the first message from the record. You
  approve each message in a Mnemosyne OS window before it leaves.
- **Follow-ups.** A follow-up date goes to your Agenda.

## Where the data comes from

- France: the public API *Recherche d'entreprises*
  (`recherche-entreprises.api.gouv.fr`). It is free and needs no key.
  Companies that refuse commercial prospecting are marked as such.
- The company website, read through Mnemosyne OS.
- Optional: Apify, for phone numbers and Google Maps listings. You paste your
  own Apify key in the settings. Apify bills you directly.

## Your files

The records live in a folder you choose, as plain files on your machine.

## Permissions

`dialog:open` (your folder), `agenda:write` (follow-up dates), `vault:read`
(your memory), `model:infer` (qualification and drafts), `places:lookup`
(Apify), `mail:send` and `mail:inbound` (messages you approve, and their
replies).

## Requirements

Mnemosyne OS 2.4.0 or later.

## Where Mnemosyne OS lives

This cartridge runs inside **Mnemosyne OS**, the sovereign, local-first memory operating system published by XPACEGEMS LLC. Its official addresses:

- Product site: <https://mnemosyne-os.io>
- Organizations: <https://mnemosyne-os.com>
- Documentation: <https://docs.mnemosyne-os.io>
- Host source: <https://github.com/Mnemosyne-OS/Mnemosyne-Neural-OS>
- Packages: the npm scope `@mnemosyne_os`

---

<sub>**[Mnemosyne OS](https://mnemosyne-os.io)** — the sovereign, local-first memory OS this cartridge runs in.
Get it at [mnemosyne-os.io/download](https://mnemosyne-os.io/download), install cartridges from the built-in MnemoHub store, or [build your own](https://mnemosyne-os.io/dev).</sub>

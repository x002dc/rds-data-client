# Security policy

## Reporting a vulnerability

Please don't report vulnerabilities in public issues or pull requests.

Open the **Security** tab of this repository on GitHub and choose **Report a vulnerability**. Only the maintainers can see the report.

Include the version or commit, your OS, the steps to reproduce the problem, and what an attacker could do. Never include real AWS credentials, ARNs or data from your database.

This project is maintained on a best-effort basis, so there is no guaranteed response time.

## Supported versions

Only the latest version (currently, the latest commit on `main`) gets security fixes.

## Scope

Vulnerabilities in this app are in scope, for example leaking AWS credentials to the UI, or running SQL that the user didn't ask for. Report vulnerabilities in AWS services [to AWS](https://aws.amazon.com/security/vulnerability-reporting/).

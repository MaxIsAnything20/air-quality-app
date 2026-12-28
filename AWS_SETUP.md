# Deploying the Mframapa API to AWS Lambda

Everything in the repo is ready. These are the one-time steps only you can do
(they need your AWS account). About 20 minutes.

## 1. Create an AWS account
Sign up at https://aws.amazon.com/free. Turn on MFA for the root user, then
create a budget alert (Billing -> Budgets -> "Zero spend budget") so you get
an email if anything ever costs money. This app fits easily in the free tier.

## 2. Let GitHub log in to AWS without stored keys (OIDC)
In the AWS console:

1. **IAM -> Identity providers -> Add provider**
   - Provider type: OpenID Connect
   - Provider URL: `https://token.actions.githubusercontent.com`
   - Audience: `sts.amazonaws.com`
2. **IAM -> Roles -> Create role -> Web identity**
   - Identity provider: the one you just made, audience `sts.amazonaws.com`
   - GitHub organization: `MaxIsAnything20`, repository: `air-quality-app`
   - Permissions: attach `AWSCloudFormationFullAccess`, `AWSLambda_FullAccess`,
     `AmazonAPIGatewayAdministrator`, `AmazonS3FullAccess`, `IAMFullAccess`,
     `CloudWatchLogsFullAccess`. (Broad on purpose to get started; tightening
     this to least privilege later is a good security exercise.)
   - Name it `mframapa-github-deploy` and copy its **ARN**.

## 3. Add secrets to GitHub
Repo -> Settings -> Secrets and variables -> Actions:

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `AWS_ROLE_ARN` | the role ARN from step 2 |
| Secret | `AIRNOW_API_KEY` | your AirNow key |
| Secret | `PURPLEAIR_API_KEY` | your PurpleAir key |
| Secret | `GEMINI_API_KEY` | your Gemini key (optional) |
| Variable | `AWS_REGION` | e.g. `us-east-1` |
| Variable | `ALLOWED_ORIGIN` | your front-end URL, e.g. `https://mframapa.vercel.app` |

You type these straight into GitHub, so nobody else (including Claude) ever sees them.

## 4. Deploy
Actions tab -> **Deploy API to AWS** -> Run workflow. The last step prints
`ApiUrl`. Test it:

```
curl "<ApiUrl>/api/airnow/aq/forecast/zipCode/?format=application/json&zipCode=15213"
```

## Notes
- The push-notification routes need the Upstash Redis variables
  (`KV_REST_API_URL`, `KV_REST_API_TOKEN`, VAPID keys). They're not wired into
  the Lambda yet; Vercel still handles those.
- To tear everything down: `aws cloudformation delete-stack --stack-name mframapa-api`.

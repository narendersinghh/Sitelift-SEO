# Google Cloud Console OAuth Setup for Sitelift

To connect your websites to Google Analytics 4 (GA4) and Google Search Console (GSC):

1. Go to Google Cloud Console (https://console.cloud.google.com/).
2. Create a new project named "Sitelift SEO".
3. Under APIs & Services > Library, enable:
   - Google Analytics Data API
   - Google Search Console API
4. Under APIs & Services > OAuth consent screen:
   - User Type: External
   - Scopes:
     - `https://www.googleapis.com/auth/analytics.readonly`
     - `https://www.googleapis.com/auth/webmasters.readonly`
5. Under APIs & Services > Credentials:
   - Create Credentials > OAuth Client ID
   - Application Type: Web application
   - Authorized Redirect URIs: `https://yourdomain.com/connections/google-callback`
6. Copy the Client ID and Client Secret into Sitelift Settings.

{{/*
Expand the name of the chart.
*/}}
{{- define "guarded-k8s-healer.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "guarded-k8s-healer.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Create chart name and version as used by the chart label.
*/}}
{{- define "guarded-k8s-healer.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels (always marks the gateway itself as policy/protected=true).
*/}}
{{- define "guarded-k8s-healer.labels" -}}
helm.sh/chart: {{ include "guarded-k8s-healer.chart" . }}
{{ include "guarded-k8s-healer.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: guarded-k8s-healer
app.kubernetes.io/component: gateway
policy/protected: "true"
{{- end }}

{{/*
Selector labels.
*/}}
{{- define "guarded-k8s-healer.selectorLabels" -}}
app.kubernetes.io/name: {{ include "guarded-k8s-healer.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Name of the ServiceAccount to use.
*/}}
{{- define "guarded-k8s-healer.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "guarded-k8s-healer.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
Derives the LLM provider API key environment variable name from llm.provider.
*/}}
{{- define "guarded-k8s-healer.llmApiKeyEnvName" -}}
{{- $provider := upper (default "MOCK" .Values.llm.provider) -}}
{{- if eq $provider "OPENAI" -}}OPENAI_API_KEY
{{- else if eq $provider "ANTHROPIC" -}}ANTHROPIC_API_KEY
{{- else if eq $provider "GOOGLE" -}}GOOGLE_GENERATIVE_AI_API_KEY
{{- end -}}
{{- end }}

{{/*
Returns "true" when the chart should create a Secret from inline values.
*/}}
{{- define "guarded-k8s-healer.createInlineSecret" -}}
{{- $llmKeyEnv := include "guarded-k8s-healer.llmApiKeyEnvName" . -}}
{{- if and (not .Values.secrets.existingSecret) (or .Values.secrets.githubToken .Values.secrets.escalationWebhookUrl (and $llmKeyEnv .Values.secrets.llmApiKey)) -}}
true
{{- end -}}
{{- end }}

{{/*
Resolved Secret name to mount via envFrom (empty if no secret is configured).
*/}}
{{- define "guarded-k8s-healer.secretName" -}}
{{- if .Values.secrets.existingSecret -}}
{{- .Values.secrets.existingSecret -}}
{{- else if (include "guarded-k8s-healer.createInlineSecret" .) -}}
{{- printf "%s-secrets" (include "guarded-k8s-healer.fullname" .) -}}
{{- end -}}
{{- end }}
